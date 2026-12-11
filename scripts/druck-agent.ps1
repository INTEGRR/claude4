# KRNL Druckbruecke - Agent fuer Windows, OHNE Node.js (PowerShell 5.1,
# auf jedem Windows 10/11 vorhanden).
#
# Holt offene Druckauftraege der KRNL-Instanz ab (Pull ueber HTTPS - die
# App erreicht den LAN-Drucker nie), druckt die PDFs still mit SumatraPDF
# und quittiert. Ist SumatraPDF nicht installiert, laedt das Skript beim
# ersten Start einmalig die portable Version in diesen Ordner (Pruefsumme
# fest hinterlegt) - installiert wird nichts.
#
# Alle Werte kommen aus druckbruecke-starten.cmd (Umgebungsvariablen):
#   KRNL_URL, DRUCK_AGENT_TOKEN, DRUCK_DRUCKER_ID, DRUCKER,
#   (Alt-Betrieb ohne Drucker-ID: DRUCK_ZIELE, DRUCK_AGENT_NAME)
#   optional DRUCK_SUMATRA = Pfad zu einer vorhandenen SumatraPDF.exe
#
# EIN Agent bedient EINEN Drucker; Etiketten werden eingepasst (fit),
# A4 nur verkleinert, wenn noetig (shrink). Je Abruf genau ein Auftrag
# (limit=1): Windows PowerShell liest grosse JSON-Antworten sonst nicht.
#
# Seit 2026-12-11 (Migration 0164) lebt die Warteschlange in KRNL: der
# Agent gibt immer nur EINEN Auftrag an Windows und holt den naechsten
# erst, wenn Windows diesen aus seiner Warteschlange entlassen hat. Im
# Takt meldet er an /api/druck/status, was Windows ueber den Drucker sagt
# (bereit, offline, Papier ...), und bekommt die Befehle aus KRNL zurueck:
# angehalten, laufenden Auftrag abbrechen, Drucker zuruecksetzen. Fehlen
# die Windows-Druckbefehle (Get-Printer), arbeitet er wie frueher.
# Fuer das Tray-Programm (krnl-druck-tray.ps1) schreibt er seinen Stand in
# status-<Drucker-ID>.json und sein Protokoll in druck-<Drucker-ID>.log.
#
# Doku: docs/module/versand.md -> "Druckbruecke". Gegenstueck fuer
# Linux/macOS: druck-agent.ts (Node).

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$Url = ('' + $env:KRNL_URL).Trim().TrimEnd('/')
$Token = ('' + $env:DRUCK_AGENT_TOKEN).Trim()
$Drucker = ('' + $env:DRUCKER).Trim()
$DruckerId = ('' + $env:DRUCK_DRUCKER_ID).Trim()
$Ziele = ('' + $env:DRUCK_ZIELE).Trim()
$Name = ('' + $env:DRUCK_AGENT_NAME).Trim()
$Intervall = 3
$AgentFassung = 'ps-2026-12-11'

if (-not $Url -or -not $Token) {
  Write-Host 'KRNL_URL und DRUCK_AGENT_TOKEN muessen gesetzt sein (druckbruecke-starten.cmd).'
  exit 1
}

$Ordner = Split-Path -Parent $MyInvocation.MyCommand.Path
$SumatraUrl = 'https://www.sumatrapdfreader.org/dl/rel/3.5.2/SumatraPDF-3.5.2-64.zip'
$SumatraSha256 = '66CCB395C9184DCE6822DFBB9970C877383B3EAD6D9417B5106A844AAC512989'

# --- JSON: Windows PowerShell 5.1 begrenzt ConvertFrom-Json auf ~2 MB -----
$Serializer = $null
try {
  Add-Type -AssemblyName System.Web.Extensions
  $Serializer = New-Object System.Web.Script.Serialization.JavaScriptSerializer
  $Serializer.MaxJsonLength = [int]::MaxValue
} catch {
  $Serializer = $null
}

function Lies-Json([string]$text) {
  if ($Serializer) { return $Serializer.DeserializeObject($text) }
  return ($text | ConvertFrom-Json -AsHashtable)
}

function Schreib-Json($wert) {
  if ($Serializer) { return $Serializer.Serialize($wert) }
  return ($wert | ConvertTo-Json -Compress)
}

# --- SumatraPDF finden oder portabel holen -------------------------------
function Finde-Sumatra {
  $kandidaten = @()
  if ($env:DRUCK_SUMATRA) { $kandidaten += $env:DRUCK_SUMATRA }
  $kandidaten += (Join-Path $Ordner 'SumatraPDF.exe')
  if ($env:LOCALAPPDATA) { $kandidaten += (Join-Path $env:LOCALAPPDATA 'SumatraPDF\SumatraPDF.exe') }
  if ($env:ProgramFiles) { $kandidaten += (Join-Path $env:ProgramFiles 'SumatraPDF\SumatraPDF.exe') }
  if (${env:ProgramFiles(x86)}) { $kandidaten += (Join-Path ${env:ProgramFiles(x86)} 'SumatraPDF\SumatraPDF.exe') }
  foreach ($k in $kandidaten) {
    if ($k -and (Test-Path -LiteralPath $k)) { return $k }
  }
  return $null
}

function Hole-Sumatra {
  if (-not [Environment]::Is64BitOperatingSystem) {
    throw 'SumatraPDF fehlt: bitte von https://www.sumatrapdfreader.org installieren (32-Bit-Windows).'
  }
  Write-Host 'SumatraPDF (portabel) wird einmalig in diesen Ordner geladen ...'
  $zip = Join-Path $Ordner 'SumatraPDF.zip'
  Invoke-WebRequest -Uri $SumatraUrl -OutFile $zip -UseBasicParsing
  $hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
  if ($hash -ne $SumatraSha256) {
    Remove-Item -LiteralPath $zip -Force
    throw "SumatraPDF-Download hat eine unerwartete Pruefsumme ($hash) - abgebrochen."
  }
  $entpackt = Join-Path $Ordner 'SumatraPDF-entpackt'
  if (Test-Path -LiteralPath $entpackt) { Remove-Item -LiteralPath $entpackt -Recurse -Force }
  Expand-Archive -LiteralPath $zip -DestinationPath $entpackt -Force
  $exe = Get-ChildItem -LiteralPath $entpackt -Filter 'SumatraPDF*.exe' | Select-Object -First 1
  if (-not $exe) { throw 'Im SumatraPDF-Archiv fehlt die Programmdatei.' }
  $ziel = Join-Path $Ordner 'SumatraPDF.exe'
  Move-Item -LiteralPath $exe.FullName -Destination $ziel -Force
  Remove-Item -LiteralPath $entpackt -Recurse -Force
  Remove-Item -LiteralPath $zip -Force
  Write-Host 'SumatraPDF bereit.'
  return $ziel
}

$Sumatra = Finde-Sumatra
if (-not $Sumatra) { $Sumatra = Hole-Sumatra }

# --- Protokoll und Stand fuer das Tray-Programm ---------------------------
$Kennung = if ($DruckerId) { $DruckerId } else { 'alt' }
$LogDatei = Join-Path $Ordner ('druck-' + $Kennung + '.log')
$StatusDatei = Join-Path $Ordner ('status-' + $Kennung + '.json')
$ResetDatei = Join-Path $Ordner ('reset-' + $Kennung + '.flag')

function Melde([string]$text) {
  $zeile = '[' + (Get-Date -Format s) + '] ' + $text
  Write-Host $zeile
  try {
    if ((Test-Path -LiteralPath $LogDatei) -and ((Get-Item -LiteralPath $LogDatei).Length -gt 1MB)) {
      Move-Item -LiteralPath $LogDatei -Destination ($LogDatei + '.alt') -Force
    }
    Add-Content -LiteralPath $LogDatei -Value $zeile -Encoding UTF8
  } catch { }
}

$Stand = @{ name = $Name; drucker = $Drucker; bereit = $true; text = ''; in_windows = 0; laufend = ''; wartend = 0; pausiert = $false; kontakt = $true; fehler = '' }
function Schreib-Stand {
  try {
    $Stand['zeit'] = (Get-Date).ToUniversalTime().ToString('s') + 'Z'
    $Stand['pid'] = $PID
    [IO.File]::WriteAllText($StatusDatei, (Schreib-Json $Stand), (New-Object Text.UTF8Encoding($false)))
  } catch { }
}

# --- Was Windows ueber den Drucker weiss ----------------------------------
$IstAdmin = $false
try {
  $ich = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  $IstAdmin = $ich.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
} catch { $IstAdmin = $false }

$KannPruefen = [bool](Get-Command Get-Printer -ErrorAction SilentlyContinue) -and [bool](Get-Command Get-PrintJob -ErrorAction SilentlyContinue)
$WinDrucker = $Drucker
if ($KannPruefen -and -not $WinDrucker) {
  try {
    $standard = Get-CimInstance -ClassName Win32_Printer -Filter 'Default=True' | Select-Object -First 1
    if ($standard) { $WinDrucker = $standard.Name }
  } catch { }
  if (-not $WinDrucker) { $KannPruefen = $false }
}

$StoerWorte = @{
  'Offline' = 'ist aus oder nicht verbunden (Windows meldet: offline)'
  'Error' = 'meldet einen Fehler'
  'PaperJam' = 'hat einen Papierstau'
  'PaperOut' = 'hat kein Papier'
  'PaperProblem' = 'hat ein Papierproblem'
  'OutputBinFull' = 'hat ein volles Ausgabefach'
  'NotAvailable' = 'ist nicht verfuegbar'
  'NoToner' = 'hat keinen Toner'
  'UserIntervention' = 'wartet auf einen Eingriff am Geraet'
  'OutOfMemory' = 'hat zu wenig Speicher'
  'DoorOpen' = 'hat eine offene Klappe'
  'ServerUnknown' = 'ist nicht erreichbar'
  'Paused' = 'ist in Windows angehalten'
  'PendingDeletion' = 'wird in Windows gerade entfernt'
}

function Windows-Auftraege {
  if (-not $KannPruefen) { return @() }
  try { return @(Get-PrintJob -PrinterName $WinDrucker -ErrorAction Stop) } catch { return @() }
}

# Liefert @{ bereit; text; in_windows } - ohne Pruefmoeglichkeit immer bereit.
function Drucker-Zustand {
  $z = @{ bereit = $true; text = ''; in_windows = 0 }
  if (-not $KannPruefen) { return $z }
  try {
    $d = Get-Printer -Name $WinDrucker -ErrorAction Stop
  } catch {
    $z['bereit'] = $false
    $bekannt = ''
    try {
      $namen = @(Get-Printer -ErrorAction Stop | ForEach-Object { ('' + $_.Name) -replace '[^\x20-\x7E]', '?' })
      if ($namen.Count -gt 0) { $bekannt = ' Windows kennt: ' + ($namen -join ' | ') + '.' }
    } catch { }
    $z['text'] = 'Windows kennt keinen Drucker mit dem Namen "' + $WinDrucker + '" - in KRNL unter Einstellungen -> Arbeitsplaetze den Namen genau wie in Windows eintragen und das Paket neu laden.' + $bekannt
    return $z
  }
  $status = '' + $d.PrinterStatus
  if ($StoerWorte.ContainsKey($status)) {
    $z['bereit'] = $false
    $z['text'] = 'Der Drucker ' + $StoerWorte[$status] + '.'
  }
  $auftraege = Windows-Auftraege
  $z['in_windows'] = $auftraege.Count
  if ($z['bereit']) {
    foreach ($a in $auftraege) {
      $js = '' + $a.JobStatus
      if ($js -match 'Error|Offline|PaperOut|Blocked|UserIntervention') {
        $z['bereit'] = $false
        $z['text'] = 'Ein Auftrag haengt in Windows (' + $js + ') - Drucker pruefen oder zuruecksetzen.'
        break
      }
    }
  }
  return $z
}

function Entferne-Auftraege($ids) {
  foreach ($a in (Windows-Auftraege)) {
    if (($null -eq $ids) -or ($ids -contains $a.Id)) {
      try { Remove-PrintJob -PrinterName $WinDrucker -ID $a.Id -ErrorAction Stop } catch { }
    }
  }
}

# Alles aus der Windows-Warteschlange dieses Druckers nehmen. Bleibt etwas
# haengen und laeuft der Agent als Administrator, den Druckdienst neu
# starten und dessen Ablage leeren (der von Microsoft beschriebene Weg).
function Setze-Zurueck {
  if (-not $KannPruefen) { return 'Zuruecksetzen geht an diesem PC nicht (Windows-Druckbefehle fehlen).' }
  Entferne-Auftraege $null
  Start-Sleep -Seconds 3
  $rest = @(Windows-Auftraege).Count
  if ($rest -eq 0) { return '' }
  if (-not $IstAdmin) {
    return ('' + $rest + ' Auftrag/Auftraege haengen noch in Windows - im Tray-Programm "Druckdienst neu starten" waehlen (braucht Administratorrechte).')
  }
  try {
    Stop-Service -Name Spooler -Force -ErrorAction Stop
    $ablage = Join-Path $env:SystemRoot 'System32\spool\PRINTERS'
    Get-ChildItem -LiteralPath $ablage -File -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
    Start-Service -Name Spooler -ErrorAction Stop
    Start-Sleep -Seconds 2
    return ''
  } catch {
    try { Start-Service -Name Spooler -ErrorAction SilentlyContinue } catch { }
    return ('Druckdienst liess sich nicht neu starten: ' + $_.Exception.Message)
  }
}

# --- Abholen, drucken, quittieren ----------------------------------------
$Kopf = @{ Authorization = "Bearer $Token" }
$Abfrage = @()
if ($DruckerId) {
  $Abfrage += 'drucker=' + [uri]::EscapeDataString($DruckerId)
} else {
  if ($Ziele) { $Abfrage += 'ziele=' + [uri]::EscapeDataString($Ziele) }
  if ($Name) { $Abfrage += 'name=' + [uri]::EscapeDataString($Name) }
}
$Abfrage += 'limit=1'
$AbholUrl = "$Url/api/druck/abholen?" + ($Abfrage -join '&')

function Sicherer-Dateiname([string]$roh) {
  $s = ('' + $roh) -replace '[^A-Za-z0-9._-]', '_'
  if (-not $s) { $s = 'druck' }
  if ($s -notmatch '\.pdf$') { $s += '.pdf' }
  return $s
}

function Sende-Json([string]$pfad, $koerper) {
  $bytes = [Text.Encoding]::UTF8.GetBytes((Schreib-Json $koerper))
  return Invoke-WebRequest -Uri ($Url + $pfad) -Method Post -Headers $Kopf `
    -ContentType 'application/json; charset=utf-8' -Body $bytes -UseBasicParsing -TimeoutSec 60
}

function Fehler-Code($fehler) {
  try { return [int]$fehler.Exception.Response.StatusCode } catch { return 0 }
}

# Stand an KRNL melden; Antwort = Befehle aus KRNL. Ohne Drucker-ID
# (Alt-Betrieb) und bei einer KRNL-Fassung ohne Statusstelle: $null.
$StatusStelle = [bool]$DruckerId
function Melde-Status($zustand, [string]$laufend, [bool]$zurueckgesetzt) {
  $Stand['bereit'] = $zustand['bereit']
  $Stand['text'] = $zustand['text']
  $Stand['in_windows'] = $zustand['in_windows']
  $Stand['laufend'] = $laufend
  if (-not $StatusStelle) { Schreib-Stand; return $null }
  $koerper = @{
    drucker = $DruckerId
    zustand = @{ bereit = $zustand['bereit']; text = $zustand['text']; in_windows = $zustand['in_windows']; agent = $AgentFassung; admin = $IstAdmin }
  }
  if ($laufend) { $koerper['laufend'] = $laufend }
  if ($zurueckgesetzt) { $koerper['zurueckgesetzt'] = $true }
  try {
    $antwort = Lies-Json (Sende-Json '/api/druck/status' $koerper).Content
  } catch {
    # KRNL kennt die Statusstelle noch nicht: wie frueher weiterarbeiten.
    # 404 traegt auch "Drucker unbekannt" - das meldet dann die Abholstelle.
    if (((Fehler-Code $_) -eq 404) -or ((Fehler-Code $_) -eq 405)) { Schreib-Stand; return $null }
    throw
  }
  # Der Name unter Windows gilt, wie er in KRNL steht - aendert ihn dort
  # jemand, druckt der Agent ab der naechsten Runde auf den neuen Namen.
  $soll = ('' + $antwort['druckername']).Trim()
  if ($soll -and ($soll -ne $script:Drucker)) {
    Melde ('Druckername aus KRNL uebernommen: "' + $soll + '" (bisher "' + $script:Drucker + '")')
    $script:Drucker = $soll
    $script:WinDrucker = $soll
    $Stand['drucker'] = $soll
  }
  $Stand['kontakt'] = $true
  $Stand['fehler'] = ''
  $Stand['wartend'] = [int]$antwort['wartend']
  $Stand['pausiert'] = [bool]$antwort['pausiert']
  Schreib-Stand
  return $antwort
}

function Quittiere($id, [bool]$ok, [string]$fehler) {
  $koerper = @{ id = $id; ok = $ok }
  if ($fehler) { $koerper['fehler'] = $fehler }
  try {
    Sende-Json '/api/druck/quittieren' $koerper | Out-Null
  } catch {
    # 409 = in KRNL inzwischen abgebrochen oder schon quittiert: erledigt.
    if ((Fehler-Code $_) -ne 409) { throw }
  }
}

# Uebergibt das PDF an Windows und wartet, bis Windows den Auftrag aus der
# Warteschlange entlassen hat. Liefert '' (gedruckt), 'abgebrochen' oder
# wirft mit einer Fehlermeldung in Klartext.
function Drucke($job, [string]$datei) {
  $typ = $job['druckerTyp']
  $seiten = 1
  try { if ($job['seiten']) { $seiten = [Math]::Max(1, [int]$job['seiten']) } } catch { $seiten = 1 }
  $skalierung = 'shrink'
  if ($typ -eq 'label') { $skalierung = 'fit' }
  if ($Drucker) { $ziel = '-print-to "' + $Drucker + '"' } else { $ziel = '-print-to-default' }
  $argumente = $ziel + ' -print-settings ' + $skalierung + ' -silent "' + $datei + '"'

  $vorher = @((Windows-Auftraege) | ForEach-Object { $_.Id })
  $start = @{ FilePath = $Sumatra; ArgumentList = $argumente; PassThru = $true }
  if ([Environment]::OSVersion.Platform -eq 'Win32NT') { $start['WindowStyle'] = 'Hidden' }
  $p = Start-Process @start
  $frist = 60 + 15 * $seiten
  if (-not $p.WaitForExit($frist * 1000)) {
    try { $p.Kill() } catch { }
    $neu = @((Windows-Auftraege) | Where-Object { $vorher -notcontains $_.Id } | ForEach-Object { $_.Id })
    if ($neu.Count -gt 0) { Entferne-Auftraege $neu }
    throw ('SumatraPDF antwortet nicht (' + $frist + ' s) - Drucker pruefen. Der Auftrag wurde aus Windows entfernt.')
  }
  if ($p.ExitCode -ne 0) { throw ('SumatraPDF meldet Fehler ' + $p.ExitCode + ' - Druckername pruefen: "' + $Drucker + '"') }
  if (-not $KannPruefen) { return '' }

  # Unsere Auftraege = alles, was seit der Uebergabe neu in Windows liegt.
  $unsere = @((Windows-Auftraege) | Where-Object { $vorher -notcontains $_.Id } | ForEach-Object { $_.Id })
  $ende = (Get-Date).AddSeconds(120 + 30 * $seiten)
  while ($unsere.Count -gt 0) {
    Start-Sleep -Seconds $Intervall
    $liegen = @((Windows-Auftraege) | ForEach-Object { $_.Id })
    $unsere = @($unsere | Where-Object { $liegen -contains $_ })
    if ($unsere.Count -eq 0) { break }
    $befehl = $null
    try { $befehl = Melde-Status (Drucker-Zustand) ('' + $job['id']) $false } catch { $Stand['kontakt'] = $false; Schreib-Stand }
    if ($befehl -and ($befehl['abbrechen'] -or $befehl['zuruecksetzen'])) {
      Entferne-Auftraege $unsere
      return 'abgebrochen'
    }
    if (Test-Path -LiteralPath $ResetDatei) {
      Entferne-Auftraege $unsere
      return 'abgebrochen'
    }
    if ((Get-Date) -gt $ende) {
      Entferne-Auftraege $unsere
      $z = Drucker-Zustand
      $grund = if ($z['text']) { ' ' + $z['text'] } else { '' }
      throw ('Der Drucker hat den Auftrag nicht innerhalb von ' + [int]((120 + 30 * $seiten) / 60) + ' Minuten gedruckt - aus Windows entfernt.' + $grund)
    }
  }
  return ''
}

# Eine Runde: Stand melden, Befehle befolgen, hoechstens EINEN Auftrag drucken.
# Liefert $true, wenn gedruckt wurde (dann sofort weiterfragen).
function Runde {
  $zustand = Drucker-Zustand
  $lokalReset = Test-Path -LiteralPath $ResetDatei
  $befehl = Melde-Status $zustand '' $false

  if ($lokalReset -or ($befehl -and $befehl['zuruecksetzen'])) {
    Melde 'Drucker wird zurueckgesetzt (Windows-Warteschlange leeren) ...'
    $rest = Setze-Zurueck
    if ($lokalReset) { Remove-Item -LiteralPath $ResetDatei -Force -ErrorAction SilentlyContinue }
    $zustand = Drucker-Zustand
    if ($rest) {
      $zustand['bereit'] = $false
      $zustand['text'] = $rest
      Melde ('Zuruecksetzen unvollstaendig: ' + $rest)
    } else {
      Melde 'Zurueckgesetzt.'
    }
    Melde-Status $zustand '' $true | Out-Null
    return $false
  }

  if (-not $zustand['bereit']) { return $false }
  if ($befehl) {
    if (-not $befehl['aktiv']) { return $false }
    if ($befehl['pausiert']) { return $false }
    if ([int]$befehl['wartend'] -eq 0) { return $false }
  }

  $antwort = Invoke-WebRequest -Uri $AbholUrl -Headers $Kopf -UseBasicParsing -TimeoutSec 60
  $Stand['kontakt'] = $true
  $daten = Lies-Json $antwort.Content
  $jobs = $daten['jobs']
  if ($null -eq $jobs) { return $false }
  $gedruckt = $false
  foreach ($job in $jobs) {
    $gedruckt = $true
    $verzeichnis = Join-Path ([IO.Path]::GetTempPath()) ('krnl-druck-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $verzeichnis | Out-Null
    $datei = Join-Path $verzeichnis (Sicherer-Dateiname $job['dateiname'])
    $ok = $true
    $fehler = ''
    $ausgang = ''
    try {
      [IO.File]::WriteAllBytes($datei, [Convert]::FromBase64String($job['pdfBase64']))
      try { Melde-Status $zustand ('' + $job['id']) $false | Out-Null } catch { }
      $ausgang = Drucke $job $datei
      if ($ausgang -eq 'abgebrochen') {
        Melde ('abgebrochen: ' + $job['dateiname'])
      } else {
        Melde ('gedruckt: ' + $job['dateiname'])
      }
    } catch {
      $ok = $false
      $fehler = $_.Exception.Message
      Melde ('FEHLER ' + $job['dateiname'] + ': ' + $fehler)
    } finally {
      Remove-Item -LiteralPath $verzeichnis -Recurse -Force -ErrorAction SilentlyContinue
    }
    if ($ausgang -eq 'abgebrochen') {
      # In KRNL abgebrochen: die Quittung laeuft ins Leere (409). Nach einem
      # Zuruecksetzen als Fehler melden, damit der Auftrag nicht kreist -
      # auf der Seite "Druck" laesst er sich noch einmal drucken.
      Quittiere $job['id'] $false 'Abgebrochen: der Drucker wurde zurueckgesetzt'
    } else {
      Quittiere $job['id'] $ok $fehler
    }
  }
  return $gedruckt
}

# Verstaendliche Stoerungen statt HTTP-Rohtext (PowerShell 5.1 und 7).
function Stoerungs-Text($fehler) {
  $code = Fehler-Code $fehler
  if ($code -eq 401) { return 'Agent-Token ungueltig - Paket unter Einstellungen -> Arbeitsplaetze -> Drucker neu laden' }
  if ($code -eq 404) { return 'Drucker in KRNL unbekannt - Paket unter Einstellungen -> Arbeitsplaetze -> Drucker neu laden' }
  return $fehler.Exception.Message
}

$wer = if ($DruckerId) { 'Drucker-ID ' + $DruckerId } else { 'Ziele: ' + $(if ($Ziele) { $Ziele } else { 'alle' }) }
$wohin = if ($Drucker) { $Drucker } else { 'Standarddrucker' }
Melde ('Druckbruecke aktiv (' + $AgentFassung + ') - ' + $Url + ', ' + $wer + ', Drucker: ' + $wohin)
Melde ('SumatraPDF: ' + $Sumatra)
if (-not $KannPruefen) { Melde 'Hinweis: Windows-Druckbefehle (Get-Printer) fehlen - Druckerzustand wird nicht geprueft.' }

$stoerungGemeldet = $false
while ($true) {
  try {
    # Solange Auftraege kommen, sofort weiterfragen; sonst im Takt.
    $gedruckt = Runde
    $stoerungGemeldet = $false
    if ($gedruckt) { continue }
  } catch {
    $text = Stoerungs-Text $_
    $Stand['kontakt'] = $false
    $Stand['fehler'] = $text
    Schreib-Stand
    if (-not $stoerungGemeldet) {
      Melde ('Stoerung: ' + $text + ' - versuche weiter')
      $stoerungGemeldet = $true
    }
  }
  Start-Sleep -Seconds $Intervall
}
