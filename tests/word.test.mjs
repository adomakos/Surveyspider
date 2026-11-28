// Checks the Word 97–2003 (.doc, .dot) and Rich Text (.rtf) readers (public/index.html, between DOC-START and
// DOC-END) on real files saved by a word processor from a made-up questionnaire (tests/fixtures/word/). The .docx
// family is read by mammoth in the browser and is checked in the browser tests.
import { readFileSync } from "node:fs";
const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const doc = html.slice(html.indexOf("/*DOC-START*/"), html.indexOf("/*DOC-END*/"));
const imp = html.slice(html.indexOf("/*IMPORT-START*/"), html.indexOf("/*IMPORT-END*/"));
const likertWords = html.match(/const LIKERT_WORDS = [^\n]+/)[0];
const { wordBinaryToLines, rtfToLines, parseQuestionnaire } = new Function(`${likertWords}\n${imp}\n${doc}\nreturn { wordBinaryToLines, rtfToLines, parseQuestionnaire };`)();
const file = (n) => { const b = readFileSync(new URL("fixtures/word/" + n, import.meta.url)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };

let pass = 0, fail = 0;
const check = (name, ok, info) => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || info === undefined ? "" : "  " + JSON.stringify(info)}`); };

const expectLines = (name, lines) => {
  check(`${name}: title and introduction come first`, lines[0] === "SURVEY ON STRATEGIC CHANGE IN FIRMS" && /^Thank you for agreeing/.test(lines[1]), lines.slice(0, 2));
  check(`${name}: each table row is its own line, cells separated`, lines.includes("1.\tIn this firm we establish a clear rationale for the change we decide to make.\t1\t2\t3\t4\t5\t6\t7") && lines.includes("3.\tIn this firm we explain the reasons for making the change and its benefits for our firm\t1\t2\t3\t4\t5\t6\t7"), lines);
  check(`${name}: empty cells don't end a row`, lines.includes("4.\tIn this firm we involve employees in planning the change\t1\t\t3\t\t5\t\t7"), lines.filter((l) => l.startsWith("4.")));
  check(`${name}: text after a table starts a new line`, lines.includes("SECTION VII: ABOUT YOUR COMPANY CHARACTERISTICS"), lines);
  const q = parseQuestionnaire(lines, "file").questions, rated = q.filter((x) => x.type === "rating");
  check(`${name}: the questionnaire reads into rating statements and choices`, rated.length >= 3 && rated.every((x) => x.scale.max === 7 && x.scale.minLabel === "Strongly disagree") && q.some((x) => x.text === "Your gender:" && x.options.join("|") === "Female|Male") && q.some((x) => x.text === "Company size" && x.options.length === 3), q.map((x) => [x.type, x.text, x.options]));
};
expectLines("Word 97–2003 document (.doc)", wordBinaryToLines(file("q.doc")));
expectLines("Word 97–2003 template (.dot)", wordBinaryToLines(file("q.dot")));
expectLines("Rich Text (.rtf)", rtfToLines(new TextDecoder("latin1").decode(file("q.rtf"))));

const err = (n) => { try { wordBinaryToLines(file(n)); return null; } catch (e) { return e && e.doc; } };
check("Word 95 and older files get their own message", err("word95.doc") === "old");
check("password-protected files get their own message", err("locked.doc") === "encrypted");
check("a Word 2007+ file is not mistaken for a Word 97 file", err("q.docx") === "notword");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
