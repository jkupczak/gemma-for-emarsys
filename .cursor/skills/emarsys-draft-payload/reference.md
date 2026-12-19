# Emarsys draft payload reference

## Save body shape

The Draft Fill PUT body is JSON: `{ "campaign": { ... } }`.

Do not change `campaign._id`, `suite_campaign_id`, `customer_id`, or `template_resources` when filling copy. The apply script leaves those untouched.

## Where copy lives

| Target | Path | Notes |
|--------|------|--------|
| Subject | `contents[lang].email_basics.subject` | Plain string; may include `{{ }}` ESL. |
| Preview | `contents[lang].email_basics.preheader` | Plain string. |
| Block text | `contents[lang].blocks[i].content[field].value` | HTML (`h1`, `copy`, `article_title`, `article_CTAText`, …). |
| Link / image | `contents[lang].blocks[i].content[field].attributes` | `href`, `src`, `alt`, … |

Each block has two ids:

| Field on `blocks[]` entry | Role |
|---------------------------|------|
| `_id` | **Block instance id** — unique among siblings in that locale’s `blocks` array. Example: `"6b216397310fccc5af000002"`. |
| `template` | **Catalog template id** — points at `template_resources.available_block_templates[]._id`. |

Prefer **`blockId` (`blocks[]._id`)** in slot mappings so block order can differ per language.

### Block instance `_id` must be unique in each `blocks[]`

Within **`campaign.contents[lang].blocks`**, two entries **must not** share the same `_id`. Emarsys treats `_id` as the identity of that block placement in the email. Duplicates (e.g. inserting a “new” block but copying `_id` from an existing one, or reusing the catalog template’s `_id` as the instance `_id`) corrupt the draft and can break save or the editor.

**Cross-locale:** The *same* instance `_id` often appears under multiple languages for the “same” slot in the layout (e.g. `6b16d859cb6e1813fe000006` in `en-US` and `de`). That is normal. Uniqueness is required **within one locale’s array**, not globally across all languages.

**When adding a block** (future / manual / structural edits):

1. Pick `template` from `available_block_templates` (catalog `_id` goes in `blocks[].template` only).
2. Assign a **new** `blocks[]._id` that is a unused 24-character hex string (same style as existing ids).
3. Before assigning, collect every `_id` already in **that locale’s** `blocks[]` (and avoid reusing one that still belongs to another entry in the same array).
4. Do **not** duplicate an existing block object in the array without changing `_id` — a JSON copy-paste of a block leaves duplicate `_id`s.

Optional check before save:

```bash
node -e "
const p=require('fs').readFileSync(process.argv[1],'utf8'); const j=JSON.parse(p);
for (const [lang, c] of Object.entries(j.campaign.contents||{})) {
  const ids=(c.blocks||[]).map(b=>b._id);
  const dup=ids.filter((id,i)=>ids.indexOf(id)!==i);
  if (dup.length) console.error(lang, 'duplicate block _id:', [...new Set(dup)]);
}"
path/to/payload.json
```

## Languages

- `campaign.master_locale` is the template when **adding** a locale: deep-clone `contents[master_locale]` then overwrite mapped fields.
- CSV columns rarely match Emarsys keys exactly. Use **`localeAliases`** in the mapping file (e.g. `SP` → `es`, `PT` → `pt`, `PO` → `pl`, `SW` → `sv`).
- Payload locales **not** present in the CSV are never removed.

## Sample inputs in this repo

- Payload: [extension/magic-fill/example-payload-from-emarsys.txt](../../../extension/magic-fill/example-payload-from-emarsys.txt) (large).
- Copy CSV: [extension/magic-fill/example-copy-from-user.csv](../../../extension/magic-fill/example-copy-from-user.csv) — tab-separated, **`Context`** label column, language columns `SP`, `PT`, `PO`, `SW`. Labels are organizational (e.g. multiline `"DAY 0 EMAIL\nSubject line aim for 50 char"`), not Emarsys field names.

## Mapping file schema (`version: 1`)

```json
{
  "version": 1,
  "labelColumn": "Context",
  "masterLocale": "en-US",
  "localeAliases": { "SP": "es", "PT": "pt" },
  "slots": [
    {
      "id": "subject",
      "labelMatch": { "type": "includes", "text": "Subject line" },
      "target": { "type": "email_basics", "field": "subject" },
      "valueMode": "plain"
    },
    {
      "id": "headline",
      "labelMatch": { "type": "exact", "text": "Header" },
      "target": {
        "type": "block",
        "field": "h1",
        "blockSelector": { "blockId": "6b16d859cb6e1813fe000006" }
      },
      "valueMode": "plain"
    }
  ]
}
```

### `labelMatch`

- `includes` (default): match if any line of the CSV label contains `text` (case insensitive).
- `exact`: normalized single-line equality.
- `regex`: `text` is a RegExp source.

### `blockSelector` (one of)

| Key | Meaning |
|-----|---------|
| `blockId` | `blocks[]._id` |
| `blockIndex` | Index in `blocks[]` |
| `template` | `blocks[].template`; optional `index` among matches |
| `hasField` | Nth block containing `content[field]`; optional `index` (default 0) |

### `valueMode`

- `plain`: For `.value` HTML fields, keep outer tag wrapper when possible; newlines become `<br>`.
- `html`: Replace `.value` entirely with cell text (use when the cell contains markup).
- `auto` (default): `html` if the cell looks like HTML, else `plain`.

### `allowEmpty`

Default false — blank CSV cells skip that locale/slot (avoid wiping fields).

## Inspecting a payload before mapping

```bash
node scripts/inspect-draft-slots.mjs \
  --payload extension/magic-fill/example-payload-from-emarsys.txt \
  --locale en-US
```

Read `email_basics` and each `blocks[]` entry’s `fields` snippets. Align CSV rows (Header, Body, CTA, …) to the best-matching field by **meaning**, not by name. When two blocks share `copy`, use `blockId` from the block that matches layout (hero vs footer). If ambiguous, **ask the user** — do not guess.

## Applying copy

```bash
node scripts/apply-draft-copy.mjs \
  --payload path/to/payload.json \
  --csv path/to/copy.csv \
  --mapping path/to/mapping.json \
  --dry-run

node scripts/apply-draft-copy.mjs \
  --payload path/to/payload.json \
  --csv path/to/copy.csv \
  --mapping path/to/mapping.json \
  --out path/to/payload-filled.json
```

Outputs `*-filled.json` and `*-filled.report.json` (or `--out` basename `.report.json`).

Report sections: `localesAdded`, `fieldsChanged`, `skipped`, `unmappedLabels`, `tokenWarnings`, `payloadLocalesPreserved`.

## After apply

User pastes the filled JSON into Gemma **Draft Fill** → **Load into Editor**. The open editor rebuilds from that payload. Emarsys does not store it until the user saves the campaign. **Undo load** puts back the email from just before that load, and that restore is also unsaved.

## Protected tokens

The script warns when a write would drop `{{ ... }}` or `{# pers-token ... #}` tokens that existed in the old field value. CSV copy from Team A often **intentionally** includes new tokens — warnings are informational, not hard errors.

## Out of scope (v1 apply script)

- Adding, removing, or reordering blocks (copy-fill only). If you add blocks manually or in a later structural mode, follow [Block instance `_id`](#block-instance-_id-must-be-unique-in-each-blocks).
- Changing `fromemail` / `fromname` unless explicitly mapped.
- Using `template_resources.available_block_templates` only as reference for `template` ids when inserting blocks — never assign the catalog `_id` to `blocks[]._id`.