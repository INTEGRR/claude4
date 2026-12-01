/**
 * Die Fehlerarten des Torwächters — in eigener Datei, damit auch die
 * Ausführung einer Aktion eine Abweisung melden kann, ohne den Torwächter
 * zu importieren. AktionsFehler = fachlich/Eingabe (HTTP 400),
 * RechteFehler = darf nicht (403; steht als abgewiesener Versuch im Protokoll).
 */
export class AktionsFehler extends Error {}
export class RechteFehler extends AktionsFehler {}
