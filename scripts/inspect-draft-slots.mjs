#!/usr/bin/env node
/**
 * Summarize copy-bearing fields in a draft payload (for building slot mappings).
 *
 * Usage: node scripts/inspect-draft-slots.mjs --payload <path> [--locale en-US]
 */

import fs from 'node:fs';

function parseArgs(argv) {
  const opts = {};
  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i].startsWith('--') && i + 1 < argv.length) {
      opts[argv[i].slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  if (!opts.payload) {
    console.error('Usage: node scripts/inspect-draft-slots.mjs --payload <file> [--locale en-US]');
    process.exit(1);
  }
  return opts;
}

function snippet(text, max = 80) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length <= max ? s : `${s.slice(0, max)}…`;
}

function main() {
  const opts = parseArgs(process.argv);
  const payload = JSON.parse(fs.readFileSync(opts.payload, 'utf8'));
  const campaign = payload.campaign;
  if (!campaign?.contents) {
    console.error('Invalid payload: missing campaign.contents');
    process.exit(1);
  }

  const locale =
    opts.locale ||
    campaign.master_locale ||
    Object.keys(campaign.contents)[0];

  const entry = campaign.contents[locale];
  if (!entry) {
    console.error(`Locale not found: ${locale}`);
    process.exit(1);
  }

  const out = {
    locale,
    master_locale: campaign.master_locale,
    localesInPayload: Object.keys(campaign.contents),
    email_basics: entry.email_basics || {},
    blocks: [],
  };

  (entry.blocks || []).forEach((block, index) => {
    const fields = [];
    const content = block.content || {};
    Object.keys(content).forEach((name) => {
      const field = content[name];
      if (!field || typeof field !== 'object') return;
      if (field.value != null) {
        fields.push({
          name,
          kind: 'value',
          snippet: snippet(field.value, 120),
        });
      }
      if (field.attributes && typeof field.attributes === 'object') {
        ['href', 'alt', 'src', 'title'].forEach((attr) => {
          if (field.attributes[attr] != null && String(field.attributes[attr]).trim() !== '') {
            fields.push({
              name,
              kind: 'attributes',
              attr,
              snippet: snippet(field.attributes[attr], 120),
            });
          }
        });
      }
    });
    if (fields.length) {
      out.blocks.push({
        blockIndex: index,
        blockId: block._id,
        template: block.template,
        fields,
      });
    }
  });

  console.log(JSON.stringify(out, null, 2));
}

main();