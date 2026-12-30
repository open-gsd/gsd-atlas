# Phase 6: review of the text that agents read

This record holds the reviewer's part of D-23. A text is called conformant only when the test and the reviewer both passed it. A passing test alone says nothing about the words.

## What the test checks

`node --test scripts/ste100.test.ts` checks these limits, and names the text, the place and the rule:

- An instruction has at most 20 words in a sentence.
- Another sentence has at most 25 words.
- A paragraph has at most six sentences.
- The prose has no semicolon and no contraction.

A text that is not rewritten yet is on the pending list in `scripts/ste100-inventory.ts`. The list may only shrink.

## Reviewer checklist

The reviewer did not write the text. The reviewer works with the owner's copy of ASD-STE100, which stays outside the repository.

For each text:

- [ ] The voice is active.
- [ ] A sentence gives one instruction.
- [ ] A multi-word noun has at most three words, unless it is a term of `GLOSSARY.md`.
- [ ] Each word is one the standard allows, or a term of `GLOSSARY.md`.
- [ ] An instruction that stands in a paragraph has at most 20 words in a sentence. The test counts it as other text.
- [ ] A heading is clear and short. The test does not measure headings.
- [ ] A message that the code joins from parts reads correctly as a whole. The test measures it with sample values.
- [ ] A quotation that the inventory marks is word for word.
- [ ] The text says the same as before. No condition, limit or exception is lost.

## Rules for this record

- The record names no person.
- The record quotes nothing from the standard: no rule text, no dictionary entry and no example.

## Results

| Text | Test result | Reviewer result | What was changed |
|------|-------------|-----------------|------------------|
| `atlas_how` | pass | open: not reviewed | Four short sentences in place of one. Words that all question tools share are in paragraphs of their own, with code marks. |
| `atlas_impact` | pass | open: not reviewed | Short sentences. "walk outward" is now "directly or indirectly". |
| `atlas_history` | pass | open: not reviewed | The question and the "not built" note are separate paragraphs. |
| `atlas_check` | pass | open: not reviewed | Two paragraphs: what is compared, and when the linter runs. |
| `atlas_plan` | pass | open: not reviewed | "has to" is now "must". |
| `atlas_review` | pass | open: not reviewed | The question names who reviews the change. |
| `atlas_tell` and its `action` argument | pass | open: not reviewed | Short sentences. The examples of an event and the rule for an event id are separate. The argument is not changed. |
| `code_find` and its arguments | pass | open: not reviewed | Short sentences in the tool, `kind`, `mode`, `limit`, `cwd`, `budget_tokens`, `more` and `fresh`. No semicolon. |
| `code_refs` and its arguments | pass | open: not reviewed | Short sentences in the tool, `kind` and `path`. |
| `code_context` | pass | open: not reviewed | Two sentences in place of one. |
| `code_impact` and its arguments | pass | open: not reviewed | "Walk outward" is now "Follow". `depth` has no semicolon. |
| `atlas_status` | pass | open: not reviewed | Two sentences in place of a list after a colon. |
| `lang_list` | pass | open: not reviewed | The end of the sentence is clearer. |
| `code_explain` and its arguments | pass | open: not reviewed | Short sentences in five paragraphs. `handle` and `answer_id` are shorter sentences. |
| Server instructions | pass | open: not reviewed | One paragraph for each subject, and one line for each lookup. |
| Failure text of the server | pass | open: not reviewed | The semicolon is now the end of a sentence. |

The rows above have no reviewer result, so no text of these rows is called conformant.
