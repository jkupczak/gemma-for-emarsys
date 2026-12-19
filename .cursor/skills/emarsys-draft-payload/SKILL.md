---
name: emarsys-draft-payload
description: >-
  Maps organizational copy CSVs to Emarsys content-blocks draft save payloads and applies
  updates via scripts/apply-draft-copy.mjs. Use when filling draft payloads from CSV, Draft Fill,
  Get Skeleton, multilanguage campaigns, subject/preheader/body/CTA copy, adding email blocks,
  block _id uniqueness, or extension/magic-fill/example-copy-from-user.csv.
disable-model-invocation: true
---

# Emarsys draft payload copy fill

Team A’s CSV labels will not match Team B’s Emarsys field names. Your job is to **infer a slot mapping**, get user approval, then **run the script** — never hand-edit the full payload JSON.

## Inputs

1. **Copy CSV** — tab-separated (usual). First column is labels (`Context` in samples). Other columns are languages (`SP`, `PT`, …). Cells may be multiline and quoted; may include `{{ }}` ESL.
2. **Draft payload** — JSON from Get Skeleton (the open editor, including unsaved changes; it does not save) or `extension/magic-fill/example-payload-from-emarsys.txt`.
3. **Mapping file** — you author JSON describing CSV row → payload target. Schema: [reference.md](reference.md).

## Workflow

1. **Parse the CSV mentally** — list label rows and language headers. Note empty rows (Image / Banner Copy).
2. **Inspect the payload** for the reference locale (usually `master_locale` or `en-US`):

   ```bash
   node scripts/inspect-draft-slots.mjs --payload <payload> --locale en-US
   ```

3. **Propose `localeAliases`** from CSV headers to `campaign.contents` keys (e.g. `SP`→`es`, `PT`→`pt`, `PO`→`pl`, `SW`→`sv`). Check `localesInPayload` from inspect output; alias to existing keys before creating new locales.
4. **Draft `slots[]`** — one entry per CSV row you will fill:
   - Subject / preview rows → `email_basics.subject` / `preheader`.
   - Header → likely `h1` or `article_title` on the welcome/hero block (use `blockId`).
   - Body → usually `copy` or `article` body field on the main text block (often long HTML today).
   - CTA label → `article_CTAText` or button text field; CTA URL is a separate `attributes.href` row if the CSV has one.
   - Use `labelMatch.type: "includes"` for multiline labels (e.g. `"Subject line"` inside a DAY 0 EMAIL row).
5. **Show the mapping to the user** and ask for confirmation when any slot is ambiguous (multiple `copy` blocks, unclear hero vs article).
6. **Dry-run**:

   ```bash
   node scripts/apply-draft-copy.mjs \
     --payload <payload> --csv <csv> --mapping <mapping.json> --dry-run
   ```

7. Review `fieldsChanged`, `skipped`, `unmappedLabels`, `tokenWarnings`. Fix mapping; re-run dry-run.
8. **Apply** (writes `*-filled.json` + report):

   ```bash
   node scripts/apply-draft-copy.mjs \
     --payload <payload> --csv <csv> --mapping <mapping.json> \
     --out <payload-filled.json>
   ```

9. User loads it via Gemma **Draft Fill** → paste filled JSON → **Load into Editor**. That rebuilds the open editor in the browser and does not write the draft to Emarsys. **Undo load** restores the email from immediately before that load. The restore is also unsaved.

## Rules

- **Do not** add/remove/reorder blocks in v1 copy-fill. Skip slots you cannot place confidently; report them. If the user asks you to **add** blocks later, read [reference.md — block `_id`](reference.md#block-instance-_id-must-be-unique-in-each-blocks) first.
- **Block `_id` uniqueness:** In each `contents[lang].blocks[]`, every `blocks[i]._id` must be unique in that array. Never insert a block that reuses another entry’s `_id` (common mistake: duplicating a block JSON or setting `blocks[]._id` to a template catalog id). Set `template` to the catalog id; generate a new instance `_id`. Same `_id` across *different* locales for the same layout position is fine.
- **Do not** remove payload languages missing from the CSV.
- **Do not** change `fromemail` / `fromname` unless the CSV has explicit rows and the user asked.
- Prefer **`blockId`** over `blockIndex` when the inspect output is available.
- Empty CSV cells do not clear fields (unless you set `allowEmpty: true` on a slot).
- Wrong mapping is worse than a skipped row — ask when unsure.

## Examples in this skill

| File | Purpose |
|------|---------|
| [examples/tiny-payload.json](examples/tiny-payload.json) | Minimal payload |
| [examples/tiny-copy.csv](examples/tiny-copy.csv) | Minimal CSV |
| [examples/example-mapping.json](examples/example-mapping.json) | End-to-end mapping |

Test:

```bash
node scripts/apply-draft-copy.mjs \
  --payload .cursor/skills/emarsys-draft-payload/examples/tiny-payload.json \
  --csv .cursor/skills/emarsys-draft-payload/examples/tiny-copy.csv \
  --mapping .cursor/skills/emarsys-draft-payload/examples/example-mapping.json \
  --dry-run
```

## More detail

Payload paths, mapping schema, token warnings: [reference.md](reference.md).