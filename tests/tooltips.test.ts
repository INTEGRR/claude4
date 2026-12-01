/**
 * Tooltips (Entscheidungslog 2026-12-01): jeder Knopf und jeder Haken
 * erklärt sich beim Überfahren mit der Maus — kurz, in einem Satz. Dieser
 * Wächter hält das fest: ein neuer Knopf ohne `title` macht die Suite rot.
 *
 * Geprüft werden in allen TSX-Dateien: <button>, <ActionButton>,
 * Link-Knöpfe (<Link>/<a> mit der Klasse `btn`) und Haken
 * (<input type="checkbox"> — dort zählt auch der `title` am umschließenden
 * <label>, damit der Hinweis schon über dem Text erscheint).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const WURZEL = new URL('../src', import.meta.url).pathname
const REPO = new URL('..', import.meta.url).pathname

function tsxDateien(verzeichnis: string): string[] {
  const liste: string[] = []
  for (const name of readdirSync(verzeichnis)) {
    const pfad = join(verzeichnis, name)
    if (statSync(pfad).isDirectory()) liste.push(...tsxDateien(pfad))
    else if (name.endsWith('.tsx')) liste.push(pfad)
  }
  return liste
}

/** Ende des öffnenden JSX-Tags ab `<` — das `>` auf Klammertiefe 0, außerhalb von Zeichenketten. */
function tagEnde(text: string, i: number): number {
  let tiefe = 0
  let zitat: string | null = null
  for (let j = i + 1; j < text.length; j++) {
    const c = text[j]
    if (zitat) {
      if (c === '\\') j++
      else if (c === zitat) zitat = null
      continue
    }
    if (c === '"' || c === "'" || (tiefe > 0 && c === '`')) {
      zitat = c
      continue
    }
    if (c === '{') tiefe++
    else if (c === '}') tiefe--
    else if (c === '>' && tiefe === 0) return j
  }
  return -1
}

type Art = 'knopf' | 'linkknopf' | 'haken'
interface Fund {
  datei: string
  zeile: number
  art: Art
  tag: string
  /** Fester Text des Tooltips — null bei einem Ausdruck (`title={…}`) oder am Label. */
  text: string | null
  /** Der Ausdruck bei `title={…}`. */
  ausdruck: string | null
  hat: boolean
}

const HAT_TITLE = /\btitle=/
const FESTER_TEXT = /\btitle="([^"]*)"/

/** Der Ausdruck in `title={…}` — null bei festem Text oder ohne title. */
function titelAusdruck(tag: string): string | null {
  const i = tag.search(/\btitle=\{/)
  if (i < 0) return null
  const start = tag.indexOf('{', i)
  let tiefe = 0
  for (let j = start; j < tag.length; j++) {
    if (tag[j] === '{') tiefe++
    else if (tag[j] === '}' && --tiefe === 0) return tag.slice(start + 1, j)
  }
  return null
}

function funde(): Fund[] {
  const liste: Fund[] = []
  for (const datei of tsxDateien(WURZEL)) {
    const text = readFileSync(datei, 'utf8')
    for (const m of text.matchAll(/<(button|ActionButton|Link|a|input)\b/g)) {
      const ende = tagEnde(text, m.index)
      if (ende < 0) continue
      const tag = text.slice(m.index, ende + 1)
      const name = m[1]
      let art: Art | null = null
      if (name === 'button' || name === 'ActionButton') art = 'knopf'
      else if (name === 'Link' || name === 'a') {
        if (/className=(\{`|")[^"`]*\bbtn\b/.test(tag)) art = 'linkknopf'
      } else if (/type=["']checkbox["']/.test(tag)) art = 'haken'
      if (!art) continue

      let hat = HAT_TITLE.test(tag)
      if (!hat && art === 'haken') {
        const davor = text.slice(0, m.index)
        const auf = davor.lastIndexOf('<label')
        if (auf > davor.lastIndexOf('</label>')) {
          const labelEnde = tagEnde(text, auf)
          hat = labelEnde > 0 && labelEnde < m.index && HAT_TITLE.test(text.slice(auf, labelEnde + 1))
        }
      }
      liste.push({
        datei: relative(REPO, datei),
        zeile: text.slice(0, m.index).split('\n').length,
        art,
        tag: tag.replace(/\s+/g, ' ').slice(0, 120),
        text: FESTER_TEXT.exec(tag)?.[1] ?? null,
        ausdruck: titelAusdruck(tag),
        hat,
      })
    }
  }
  return liste
}

const ALLE = funde()

test('der Scanner findet Knöpfe, Link-Knöpfe und Haken', () => {
  const je = (art: Art) => ALLE.filter((f) => f.art === art).length
  assert.ok(je('knopf') >= 400, `nur ${je('knopf')} Knöpfe — der Scanner greift nicht mehr`)
  assert.ok(je('linkknopf') >= 150, `nur ${je('linkknopf')} Link-Knöpfe`)
  assert.ok(je('haken') >= 50, `nur ${je('haken')} Haken`)
})

test('jeder Knopf und jeder Haken hat einen Tooltip', () => {
  const ohne = ALLE.filter((f) => !f.hat).map((f) => `${f.datei}:${f.zeile}  ${f.tag}`)
  assert.deepEqual(
    ohne,
    [],
    `Ohne title (kurzer Satz: was passiert beim Klick / was bewirkt der Haken):\n${ohne.join('\n')}`,
  )
})

test('Tooltips sind kurz: höchstens 110 Zeichen, nie leer', () => {
  const fest = ALLE.filter((f) => f.text !== null)
  assert.ok(fest.length >= 600, `nur ${fest.length} feste Tooltip-Texte`)
  const leer = fest.filter((f) => f.text?.trim() === '').map((f) => `${f.datei}:${f.zeile}`)
  assert.deepEqual(leer, [], 'leere Tooltips')
  const lang = fest.filter((f) => (f.text?.length ?? 0) > 110).map((f) => `${f.datei}:${f.zeile} (${f.text?.length}): ${f.text}`)
  assert.deepEqual(lang, [], `Zu lang — ein Tooltip ist ein Satz:\n${lang.join('\n')}`)
})

test('kein Tooltip fällt je nach Zustand leer aus', () => {
  // `title={bedingung ? 'Text' : undefined}` zeigt im anderen Zustand nichts —
  // beide Zweige brauchen einen Satz.
  const leer = ALLE.filter((f) => f.ausdruck !== null && /\b(undefined|null)\b/.test(f.ausdruck)).map(
    (f) => `${f.datei}:${f.zeile}  title={${f.ausdruck?.replace(/\s+/g, ' ').slice(0, 100)}}`,
  )
  assert.deepEqual(leer, [], `Tooltip kann leer ausfallen:\n${leer.join('\n')}`)
})
