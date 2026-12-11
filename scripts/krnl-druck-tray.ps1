# KRNL Druck - Tray-Programm fuer den Druck-PC (Windows 10/11, PowerShell 5.1).
#
# Sitzt unten rechts neben der Uhr und zeigt mit einer Leuchte, ob die
# Drucker dieses PCs drucken koennen: gruen = bereit, gelb = angehalten,
# rot = Drucker aus / nicht erreichbar / Stoerung / keine Verbindung zu KRNL.
# Wechselt ein Drucker auf rot, kommt eine Warnung als Sprechblase.
#
# Es startet je Drucker den Druck-Agenten (druck-agent.ps1) unsichtbar im
# Hintergrund und startet ihn neu, wenn er endet - ein eigenes
# Konsolenfenster je Drucker braucht es nicht mehr. Die Agenten schreiben
# ihren Stand in status-<Drucker-ID>.json; das Tray-Programm liest nur.
#
# Drucker, Adresse und Token stehen in drucker.json (kommt aus dem Paket
# "Paket fuer diesen PC" unter Einstellungen -> Arbeitsplaetze).
#
# Doku: docs/module/versand.md -> "Druckbruecke".

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$Ordner = Split-Path -Parent $MyInvocation.MyCommand.Path
$KonfigDatei = Join-Path $Ordner 'drucker.json'
$AgentDatei = Join-Path $Ordner 'druck-agent.ps1'

function Zeige-Fehler([string]$text) {
  [System.Windows.Forms.MessageBox]::Show($text, 'KRNL Druck', 'OK', 'Error') | Out-Null
}

if (-not (Test-Path -LiteralPath $KonfigDatei) -or -not (Test-Path -LiteralPath $AgentDatei)) {
  Zeige-Fehler 'drucker.json oder druck-agent.ps1 fehlt in diesem Ordner. Bitte das Paket aus KRNL vollstaendig entpacken.'
  exit 1
}

# Nur einmal je PC-Anmeldung: ein zweiter Start wuerde alles doppelt abholen.
$erstellt = $false
$Sperre = New-Object System.Threading.Mutex($true, 'KRNL-Druck-Tray', [ref]$erstellt)
if (-not $erstellt) {
  Zeige-Fehler 'KRNL Druck laeuft bereits (Symbol unten rechts neben der Uhr, evtl. hinter dem kleinen Pfeil).'
  exit 0
}

$Konfig = Get-Content -LiteralPath $KonfigDatei -Raw -Encoding UTF8 | ConvertFrom-Json
$Url = ('' + $Konfig.url).TrimEnd('/')
$Token = '' + $Konfig.token
$DruckerListe = @($Konfig.drucker)
if (-not $Url -or -not $Token -or $DruckerListe.Count -eq 0) {
  Zeige-Fehler 'drucker.json ist unvollstaendig (Adresse, Token oder Drucker fehlen). Paket in KRNL neu herunterladen.'
  exit 1
}

# --- Alte Druckbruecke stilllegen ------------------------------------------
# Vor diesem Programm lief je Drucker ein eigenes Konsolenfenster
# (druckbruecke-starten.cmd, startet den Agenten in einer Schleife neu).
# Liefen alt und neu nebeneinander, holten zwei Programme dieselben
# Auftraege. Deshalb beim Start: alle fremden Agenten und ihre
# Start-Schleifen beenden. Die alten Ordner bleiben liegen (tote Dateien).
function Beende-Altbetrieb {
  try {
    $alle = Get-CimInstance -ClassName Win32_Process -ErrorAction Stop | Where-Object {
      $_.CommandLine -and ($_.ProcessId -ne $PID) -and
      (($_.CommandLine -like '*druckbruecke-starten.cmd*') -or ($_.CommandLine -like '*druck-agent.ps1*'))
    }
    # Erst die Schleifen (cmd), dann die Agenten - sonst startet die Schleife neu.
    foreach ($p in ($alle | Where-Object { $_.Name -like 'cmd*' })) { try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop } catch { } }
    foreach ($p in ($alle | Where-Object { $_.Name -notlike 'cmd*' })) { try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop } catch { } }
  } catch { }
}
Beende-Altbetrieb

# --- Agenten starten und am Leben halten ----------------------------------
$script:Agenten = @{}

# Ein Agent aus einem frueheren Lauf (Tray-Programm hart beendet) liefe
# sonst doppelt: seine Prozessnummer steht in der Statusdatei.
function Raeume-Altagent($d) {
  try {
    $datei = Join-Path $Ordner ('status-' + $d.id + '.json')
    if (-not (Test-Path -LiteralPath $datei)) { return }
    $alt = Get-Content -LiteralPath $datei -Raw -Encoding UTF8 | ConvertFrom-Json
    if (-not $alt.pid) { return }
    $p = Get-Process -Id ([int]$alt.pid) -ErrorAction SilentlyContinue
    if ($p -and ($p.ProcessName -like 'powershell*')) { $p.Kill() }
  } catch { }
}

function Starte-Agent($d) {
  Raeume-Altagent $d
  $info = New-Object System.Diagnostics.ProcessStartInfo
  $info.FileName = 'powershell.exe'
  $info.Arguments = '-NoProfile -ExecutionPolicy Bypass -File "' + $AgentDatei + '"'
  $info.WorkingDirectory = $Ordner
  $info.UseShellExecute = $false
  $info.CreateNoWindow = $true
  $info.EnvironmentVariables['KRNL_URL'] = $Url
  $info.EnvironmentVariables['DRUCK_AGENT_TOKEN'] = $Token
  $info.EnvironmentVariables['DRUCK_DRUCKER_ID'] = '' + $d.id
  $info.EnvironmentVariables['DRUCK_AGENT_NAME'] = '' + $d.name
  $info.EnvironmentVariables['DRUCKER'] = '' + $d.windows
  $info.EnvironmentVariables['DRUCK_ZIELE'] = ''
  $p = [System.Diagnostics.Process]::Start($info)
  $script:Agenten['' + $d.id] = @{ prozess = $p; gestartet = (Get-Date) }
}

function Beende-Agenten {
  foreach ($id in @($script:Agenten.Keys)) {
    $p = $script:Agenten[$id]['prozess']
    try { if ($p -and -not $p.HasExited) { $p.Kill() } } catch { }
  }
  $script:Agenten = @{}
}

function Pruefe-Agenten {
  foreach ($d in $DruckerListe) {
    $id = '' + $d.id
    $eintrag = $script:Agenten[$id]
    if (-not $eintrag) { Starte-Agent $d; continue }
    $p = $eintrag['prozess']
    $tot = $true
    try { $tot = $p.HasExited } catch { $tot = $true }
    # Nach einem Absturz erst nach 10 Sekunden neu starten (kein Dauerfeuer).
    if ($tot -and (((Get-Date) - $eintrag['gestartet']).TotalSeconds -gt 10)) { Starte-Agent $d }
  }
}

# --- Stand je Drucker lesen -----------------------------------------------
# Liefert @{ ampel = 'ok'|'warn'|'fehler'; wort; text }
function Lies-Stand($d) {
  $datei = Join-Path $Ordner ('status-' + $d.id + '.json')
  $s = $null
  try {
    if (Test-Path -LiteralPath $datei) { $s = Get-Content -LiteralPath $datei -Raw -Encoding UTF8 | ConvertFrom-Json }
  } catch { $s = $null }
  if (-not $s -or -not $s.zeit) {
    return @{ ampel = 'warn'; wort = 'startet'; text = 'Das Druck-Programm startet gerade ...' }
  }
  $alter = 9999
  try { $alter = ((Get-Date).ToUniversalTime() - [datetime]::Parse($s.zeit).ToUniversalTime()).TotalSeconds } catch { $alter = 9999 }
  # Waehrend eines Drucks meldet der Agent alle paar Sekunden; die
  # Uebergabe an Windows darf aber dauern (60 s + 15 s je Seite).
  if ($alter -gt 300) {
    return @{ ampel = 'fehler'; wort = 'haengt'; text = 'Das Druck-Programm antwortet nicht - im Menue "Druck-Programme neu starten" waehlen.' }
  }
  if ($s.kontakt -eq $false) {
    $grund = if ($s.fehler) { '' + $s.fehler } else { 'keine Verbindung' }
    return @{ ampel = 'fehler'; wort = 'keine Verbindung zu KRNL'; text = 'KRNL nicht erreichbar: ' + $grund }
  }
  if ($s.bereit -eq $false) {
    $grund = if ($s.text) { '' + $s.text } else { 'Windows meldet den Drucker als nicht bereit.' }
    return @{ ampel = 'fehler'; wort = 'druckt nicht'; text = $grund }
  }
  if ($s.pausiert -eq $true) {
    return @{ ampel = 'warn'; wort = 'angehalten'; text = ('In KRNL angehalten - ' + [int]$s.wartend + ' warten.') }
  }
  if ($s.laufend) {
    return @{ ampel = 'ok'; wort = 'druckt'; text = ('Druckt gerade, ' + [int]$s.wartend + ' in der Warteschlange.') }
  }
  return @{ ampel = 'ok'; wort = 'bereit'; text = 'Bereit.' }
}

# --- Symbol und Menue -----------------------------------------------------
function Baue-Symbol([string]$ampel) {
  $farbe = [System.Drawing.Color]::FromArgb(46, 160, 67)
  if ($ampel -eq 'warn') { $farbe = [System.Drawing.Color]::FromArgb(227, 160, 8) }
  if ($ampel -eq 'fehler') { $farbe = [System.Drawing.Color]::FromArgb(207, 34, 46) }
  $bild = New-Object System.Drawing.Bitmap 32, 32
  $g = [System.Drawing.Graphics]::FromImage($bild)
  $g.SmoothingMode = 'AntiAlias'
  $g.Clear([System.Drawing.Color]::Transparent)
  $pinsel = New-Object System.Drawing.SolidBrush $farbe
  $g.FillEllipse($pinsel, 3, 3, 26, 26)
  $stift = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), 3
  # Kleines Blatt als Zeichen fuer "Druck".
  $g.DrawRectangle($stift, 11, 9, 10, 14)
  $pinsel.Dispose(); $stift.Dispose(); $g.Dispose()
  return [System.Drawing.Icon]::FromHandle($bild.GetHicon())
}

$Symbole = @{ ok = (Baue-Symbol 'ok'); warn = (Baue-Symbol 'warn'); fehler = (Baue-Symbol 'fehler') }

$Tray = New-Object System.Windows.Forms.NotifyIcon
$Tray.Icon = $Symbole['warn']
$Tray.Text = 'KRNL Druck startet ...'
$Tray.Visible = $true

$Menue = New-Object System.Windows.Forms.ContextMenuStrip
$script:Zeilen = @{}
foreach ($d in $DruckerListe) {
  $zeile = New-Object System.Windows.Forms.ToolStripMenuItem
  $zeile.Text = ('' + $d.name + ': startet ...')
  $id = '' + $d.id

  $zurueck = New-Object System.Windows.Forms.ToolStripMenuItem
  $zurueck.Text = 'Drucker zuruecksetzen (Windows-Warteschlange leeren)'
  $zurueck.Tag = $id
  $zurueck.add_Click({
    param($quelle, $e)
    try {
      Set-Content -LiteralPath (Join-Path $Ordner ('reset-' + $quelle.Tag + '.flag')) -Value 'reset' -Encoding ASCII
      $Tray.ShowBalloonTip(4000, 'KRNL Druck', 'Der Drucker wird zurueckgesetzt ...', 'Info')
    } catch { }
  })
  $protokoll = New-Object System.Windows.Forms.ToolStripMenuItem
  $protokoll.Text = 'Protokoll oeffnen'
  $protokoll.Tag = $id
  $protokoll.add_Click({
    param($quelle, $e)
    $log = Join-Path $Ordner ('druck-' + $quelle.Tag + '.log')
    if (Test-Path -LiteralPath $log) { Start-Process notepad.exe -ArgumentList ('"' + $log + '"') }
  })
  $zeile.DropDownItems.Add($zurueck) | Out-Null
  $zeile.DropDownItems.Add($protokoll) | Out-Null
  $Menue.Items.Add($zeile) | Out-Null
  $script:Zeilen[$id] = $zeile
}
$Menue.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator)) | Out-Null

$oeffnen = New-Object System.Windows.Forms.ToolStripMenuItem
$oeffnen.Text = 'Warteschlange in KRNL oeffnen'
$oeffnen.add_Click({ try { Start-Process ($Url + '/druck') } catch { } })
$Menue.Items.Add($oeffnen) | Out-Null

$dienst = New-Object System.Windows.Forms.ToolStripMenuItem
$dienst.Text = 'Druckdienst neu starten (Administrator)'
$dienst.add_Click({
  # Der von Microsoft beschriebene Weg bei haengender Warteschlange: Dienst
  # anhalten, Ablage leeren, Dienst starten. Windows fragt nach Erlaubnis.
  $befehl = 'Stop-Service Spooler -Force; Get-ChildItem (Join-Path $env:SystemRoot ''System32\spool\PRINTERS'') -File | Remove-Item -Force -ErrorAction SilentlyContinue; Start-Service Spooler'
  try {
    Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -Command "' + $befehl + '"')
    $Tray.ShowBalloonTip(4000, 'KRNL Druck', 'Der Druckdienst wird neu gestartet. Alle Auftraege in Windows sind danach weg.', 'Info')
  } catch {
    $Tray.ShowBalloonTip(4000, 'KRNL Druck', 'Nicht neu gestartet (keine Erlaubnis erteilt).', 'Warning')
  }
})
$Menue.Items.Add($dienst) | Out-Null

$neu = New-Object System.Windows.Forms.ToolStripMenuItem
$neu.Text = 'Druck-Programme neu starten'
$neu.add_Click({ try { Beende-Agenten; Pruefe-Agenten } catch { } })
$Menue.Items.Add($neu) | Out-Null

$Menue.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator)) | Out-Null
$ende = New-Object System.Windows.Forms.ToolStripMenuItem
$ende.Text = 'Beenden (es wird dann nichts mehr gedruckt)'
$ende.add_Click({
  $Takt.Stop()
  Beende-Agenten
  $Tray.Visible = $false
  [System.Windows.Forms.Application]::Exit()
})
$Menue.Items.Add($ende) | Out-Null

$Tray.ContextMenuStrip = $Menue
$Tray.add_DoubleClick({ try { Start-Process ($Url + '/druck') } catch { } })

# --- Takt: Agenten pruefen, Stand lesen, warnen ---------------------------
$script:LetzteAmpel = @{}

function Aktualisiere {
  Pruefe-Agenten
  $gesamt = 'ok'
  $kurz = @()
  foreach ($d in $DruckerListe) {
    $id = '' + $d.id
    $stand = Lies-Stand $d
    $script:Zeilen[$id].Text = ('' + $d.name + ': ' + $stand['wort'])
    $script:Zeilen[$id].ToolTipText = $stand['text']
    if ($stand['ampel'] -eq 'fehler') { $gesamt = 'fehler' }
    elseif (($stand['ampel'] -eq 'warn') -and ($gesamt -eq 'ok')) { $gesamt = 'warn' }
    $kurz += ('' + $d.name + ' ' + $stand['wort'])

    $vorher = $script:LetzteAmpel[$id]
    if (($stand['ampel'] -eq 'fehler') -and ($vorher -ne 'fehler')) {
      $Tray.ShowBalloonTip(15000, ('Drucker "' + $d.name + '" druckt nicht'), $stand['text'], 'Warning')
    }
    if (($vorher -eq 'fehler') -and ($stand['ampel'] -eq 'ok')) {
      $Tray.ShowBalloonTip(5000, ('Drucker "' + $d.name + '"'), 'Wieder bereit.', 'Info')
    }
    $script:LetzteAmpel[$id] = $stand['ampel']
  }
  $Tray.Icon = $Symbole[$gesamt]
  # Windows erlaubt hoechstens 63 Zeichen im Tooltip.
  $text = 'KRNL Druck - ' + ($kurz -join ', ')
  if ($text.Length -gt 63) { $text = $text.Substring(0, 60) + '...' }
  $Tray.Text = $text
}

$Takt = New-Object System.Windows.Forms.Timer
$Takt.Interval = 3000
$Takt.add_Tick({ try { Aktualisiere } catch { } })

try {
  Pruefe-Agenten
  $Takt.Start()
  [System.Windows.Forms.Application]::Run()
} finally {
  try { $Takt.Stop() } catch { }
  Beende-Agenten
  $Tray.Visible = $false
  $Tray.Dispose()
  try { $Sperre.ReleaseMutex() } catch { }
}
