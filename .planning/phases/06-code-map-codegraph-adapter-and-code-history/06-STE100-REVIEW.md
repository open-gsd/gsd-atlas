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
| `atlas_how` | pass | Checked: each point but the words. No finding. Words: open. | Four short sentences in place of one. Words that all question tools share are in paragraphs of their own, with code marks. |
| `atlas_impact` | pass | Checked: each point but the words. No finding. Words: open. | Short sentences. "walk outward" is now "directly or indirectly". |
| `atlas_history` | pass | Checked: each point but the words. Findings corrected after the review. Words: open. | The question and the "not built" note are separate paragraphs. After the review: New title. "Atlas does not have this tool yet." No promise of rules, the approved way or facts. |
| `atlas_check` | pass | Checked: each point but the words. Findings corrected after the review. Words: open. | Two paragraphs: what is compared, and when the linter runs. After the review: New title. The comparison with `base` names `HEAD`. The sentence on a question is in the active voice. |
| `atlas_plan` | pass | Checked: each point but the words. Findings corrected after the review. Words: open. | "has to" is now "must". After the review: "Atlas does not have this tool yet." No promise of rules, the approved way or facts. |
| `atlas_review` | pass | Checked: each point but the words. Findings corrected after the review. Words: open. | The question names who reviews the change. After the review: "Atlas does not have this tool yet." No promise of rules, the approved way or facts. |
| `atlas_tell` and its `action` argument | pass | Checked: each point but the words. Findings corrected after the review. Words: open. | Short sentences. The examples of an event and the rule for an event id are separate. The argument is not changed. After the review: The examples of an event are one sentence. |
| `code_find` and its arguments | pass | Checked: each point but the words. Findings corrected after the review. Words: open. | Short sentences in the tool, `kind`, `mode`, `limit`, `cwd`, `budget_tokens`, `more` and `fresh`. No semicolon. After the review: "the definition of a symbol". `mode` says when `auto` uses `fuzzy`. |
| `code_refs` and its arguments | pass | Checked: each point but the words. No finding. Words: open. | Short sentences in the tool, `kind` and `path`. |
| `code_context` | pass | Checked: each point but the words. No finding. Words: open. | Two sentences in place of one. |
| `code_impact` and its arguments | pass | Checked: each point but the words. No finding. Words: open. | "Walk outward" is now "Follow". `depth` has no semicolon. |
| `atlas_status` | pass | Checked: each point but the words. No finding. Words: open. | Two sentences in place of a list after a colon. |
| `lang_list` | pass | Checked: each point but the words. No finding. Words: open. | The end of the sentence is clearer. |
| `code_explain` and its arguments | pass | Checked: each point but the words. Findings corrected after the review. Words: open. | Short sentences in five paragraphs. `handle` and `answer_id` are shorter sentences. After the review: "if the store has a precise edge". |
| Server instructions | pass | Checked: each point but the words. Findings corrected after the review. Words: open. | One paragraph for each subject, and one line for each lookup. After the review: The tools that Atlas does not have, and "the definition of a symbol". |
| Failure text of the server | pass | Checked: each point but the words. No finding. Words: open. | The semicolon is now the end of a sentence. |

For the rows above, a reviewer went through each point of the checklist but the choice of words. The copy of the standard was not at its place. The reviewer has not seen the corrected texts. No text of these rows is called conformant.
