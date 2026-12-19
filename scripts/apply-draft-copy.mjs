#!/usr/bin/env node
/**
 * Apply copy from a CSV + slot mapping to an Emarsys draft save payload.
 *
 * Usage:
 *   node scripts/apply-draft-copy.mjs --payload <path> --csv <path> --mapping <path> [--out <path>] [--dry-run]
 */

import fs from 'node:fs';
import path from 'node:path';

const TOKEN_PATTERNS = [
  /\{\{[\s\S]*?\}\}/g,
  /\{#\s*pers-token:[\s\S]*?#\}/g,
];

function parseArgs(argv) {
  const opts = { dryRun: false };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      opts.dryRun = true;
      continue;
    }
    if (arg.startsWith('--') && i + 1 < argv.length) {
      const key = arg.slice(2);
      opts[key] = argv[i + 1];
      i += 1;
    }
  }
  if (!opts.payload || !opts.csv || !opts.mapping) {
    console.error(
      'Usage: node scripts/apply-draft-copy.mjs --payload <file> --csv <file> --mapping <file> [--out <file>] [--dry-run]'
    );
    process.exit(1);
  }
  return opts;
}

/** Minimal RFC 4180-style parser (supports quoted fields with newlines). */
function parseDelimitedTable(text, delimiter) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      continue;
    }
    if (ch === delimiter) {
      row.push(field);
      field = '';
      continue;
    }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && next === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
      continue;
    }
    field += ch;
  }
  row.push(field);
  if (row.length > 1 || row[0] !== '') rows.push(row);
  return rows;
}

function detectDelimiter(firstLine) {
  const tabs = (firstLine.match(/\t/g) || []).length;
  const commas = (firstLine.match(/,/g) || []).length;
  return tabs >= commas ? '\t' : ',';
}

function parseCopyCsv(csvText, labelColumnName) {
  const normalized = csvText.replace(/^\uFEFF/, '');
  const firstLine = normalized.split(/\r?\n/)[0] || '';
  const delimiter = detectDelimiter(firstLine);
  const table = parseDelimitedTable(normalized, delimiter);
  if (!table.length) return { headers: [], rows: [] };

  const headers = table[0].map((h) => String(h || '').trim());
  const labelIndex = labelColumnName
    ? headers.findIndex((h) => h.toLowerCase() === String(labelColumnName).toLowerCase())
    : 0;
  const labelCol = labelIndex >= 0 ? labelIndex : 0;

  const rows = [];
  for (let r = 1; r < table.length; r += 1) {
    const cells = table[r];
    if (!cells || !cells.length) continue;
    const label = String(cells[labelCol] ?? '').trim();
    if (!label) continue;
    const values = {};
    headers.forEach((header, idx) => {
      if (idx === labelCol) return;
      if (!header) return;
      values[header] = String(cells[idx] ?? '');
    });
    rows.push({ label, values });
  }
  return { headers, labelColumn: headers[labelCol] || 'Context', rows };
}

function normalizeLocaleKey(key) {
  return String(key || '')
    .trim()
    .replace(/_/g, '-');
}

function resolveCsvColumnToLocale(header, contents, localeAliases) {
  const raw = String(header || '').trim();
  if (!raw) return { locale: null, reason: 'empty_header' };

  if (localeAliases && Object.prototype.hasOwnProperty.call(localeAliases, raw)) {
    const mapped = String(localeAliases[raw]).trim();
    if (contents[mapped]) return { locale: mapped, via: 'alias' };
    return { locale: mapped, via: 'alias', willCreate: true };
  }

  const norm = normalizeLocaleKey(raw);
  if (contents[norm]) return { locale: norm, via: 'exact' };

  const lower = norm.toLowerCase();
  for (const key of Object.keys(contents)) {
    if (key.toLowerCase() === lower) return { locale: key, via: 'case' };
  }

  return { locale: norm, via: 'unmatched', willCreate: true };
}

function labelMatches(rowLabel, labelMatch) {
  if (!labelMatch || typeof labelMatch !== 'object') return false;
  const text = String(rowLabel || '');
  const normalized = text.replace(/\s+/g, ' ').trim();
  const type = labelMatch.type || 'includes';
  const needle = String(labelMatch.text ?? labelMatch.pattern ?? '');

  if (type === 'exact') {
    return normalized === needle.trim() || text.trim() === needle.trim();
  }
  if (type === 'regex') {
    try {
      return new RegExp(needle, 'i').test(text);
    } catch (_) {
      return false;
    }
  }
  const hay = needle.toLowerCase();
  if (normalized.toLowerCase().includes(hay)) return true;
  return text
    .split(/\n/)
    .some((line) => line.toLowerCase().includes(hay));
}

function findCsvRow(rows, labelMatch) {
  return rows.find((row) => labelMatches(row.label, labelMatch)) || null;
}

function extractTokens(value) {
  const str = String(value ?? '');
  const found = new Set();
  for (const pattern of TOKEN_PATTERNS) {
    pattern.lastIndex = 0;
    let m;
    while ((m = pattern.exec(str))) {
      found.add(m[0]);
    }
  }
  return [...found];
}

function escapeHtmlText(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function plainTextToHtmlFragment(text) {
  const lines = String(text).split(/\n/);
  return lines.map((line) => escapeHtmlText(line)).join('<br>');
}

function cellLooksLikeHtml(text) {
  return /<[a-z][\s\S]*>/i.test(String(text));
}

function applyValueMode(oldValue, newValue, valueMode) {
  const next = String(newValue ?? '');
  const mode =
    valueMode === 'html' || valueMode === 'plain'
      ? valueMode
      : cellLooksLikeHtml(next)
        ? 'html'
        : 'plain';

  if (mode === 'html') return next;

  const old = String(oldValue ?? '');
  if (!/<[a-z]/i.test(old)) return plainTextToHtmlFragment(next);

  const wrapper = old.match(/^(\s*(?:<[^>]+>\s*)*)([\s\S]*?)(\s*(?:<\/[^>]+>\s*)*)$/i);
  if (wrapper && old.includes('<')) {
    const openClose = old.match(/^(\s*<([a-zA-Z0-9]+)([^>]*)>)([\s\S]*)(<\/\2>\s*)$/);
    if (openClose) {
      return openClose[1] + plainTextToHtmlFragment(next) + openClose[5];
    }
  }
  return plainTextToHtmlFragment(next);
}

function findBlock(blocks, selector) {
  if (!Array.isArray(blocks) || !selector) return null;

  if (selector.blockId) {
    const id = String(selector.blockId);
    return blocks.find((b) => String(b._id) === id) || null;
  }

  if (Number.isInteger(selector.blockIndex)) {
    return blocks[selector.blockIndex] || null;
  }

  if (selector.template) {
    const tpl = String(selector.template);
    const matches = blocks.filter((b) => String(b.template) === tpl);
    if (selector.index != null) return matches[selector.index] || null;
    return matches[0] || null;
  }

  if (selector.hasField) {
    const field = String(selector.hasField);
    const matches = blocks.filter(
      (b) => b.content && b.content[field] && typeof b.content[field] === 'object'
    );
    const idx = selector.index != null ? Number(selector.index) : 0;
    return matches[idx] || null;
  }

  return null;
}

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function ensureLocale(contents, locale, masterLocale, report) {
  if (contents[locale]) return false;
  const master = masterLocale && contents[masterLocale];
  if (!master) {
    report.errors.push(`Cannot add locale "${locale}": master "${masterLocale}" missing in payload.`);
    return false;
  }
  contents[locale] = deepClone(master);
  report.localesAdded.push(locale);
  return true;
}

function getWritableField(block, fieldName, attr) {
  if (!block.content) block.content = {};
  if (!block.content[fieldName]) {
    block.content[fieldName] = attr ? { attributes: {} } : { value: '' };
  }
  const field = block.content[fieldName];
  if (attr) {
    if (!field.attributes) field.attributes = {};
    return { kind: 'attr', ref: field.attributes, key: attr };
  }
  if (field.value === undefined) field.value = '';
  return { kind: 'value', ref: field, key: 'value' };
}

function applySlotToLocale(campaign, locale, cellValue, slot, report, slotId) {
  if (cellValue === undefined || cellValue === null) return;
  if (String(cellValue).trim() === '' && !slot.allowEmpty) return;

  const contents = campaign.contents;
  const langEntry = contents[locale];
  if (!langEntry) return;

  const target = slot.target;
  if (!target || !target.type) return;

  let oldValue = '';
  let writeRef = null;

  if (target.type === 'email_basics') {
    if (!langEntry.email_basics) langEntry.email_basics = {};
    const field = target.field || 'subject';
    oldValue = langEntry.email_basics[field] ?? '';
    const next =
      slot.valueMode === 'html' ? String(cellValue) : String(cellValue).trim();
    if (next === oldValue) return;

    const dropped = extractTokens(oldValue).filter((t) => !extractTokens(next).includes(t));
    if (dropped.length) {
      report.tokenWarnings.push({
        slot: slotId,
        locale,
        dropped,
        path: `contents.${locale}.email_basics.${field}`,
      });
    }

    langEntry.email_basics[field] = next;
    report.fieldsChanged.push({
      slot: slotId,
      locale,
      path: `contents.${locale}.email_basics.${field}`,
    });
    return;
  }

  if (target.type === 'block') {
    const block = findBlock(langEntry.blocks, target.blockSelector || target);
    if (!block) {
      report.skipped.push({
        slot: slotId,
        locale,
        reason: 'block_not_found',
        selector: target.blockSelector || target,
      });
      return;
    }

    const fieldName = target.field;
    if (!fieldName) {
      report.skipped.push({ slot: slotId, locale, reason: 'missing_field_name' });
      return;
    }

    const writable = getWritableField(block, fieldName, target.attr);
    oldValue = writable.ref[writable.key] ?? '';
    const next = target.attr
      ? String(cellValue).trim()
      : applyValueMode(oldValue, cellValue, slot.valueMode);

    if (next === oldValue) return;

    if (!target.attr) {
      const dropped = extractTokens(oldValue).filter((t) => !extractTokens(next).includes(t));
      if (dropped.length) {
        report.tokenWarnings.push({
          slot: slotId,
          locale,
          dropped,
          path: `contents.${locale}.blocks.${block._id}.${fieldName}`,
        });
      }
    }

    writable.ref[writable.key] = next;
    report.fieldsChanged.push({
      slot: slotId,
      locale,
      path: `contents.${locale}.blocks.${block._id}.${fieldName}${target.attr ? `.attributes.${target.attr}` : ''}`,
    });
  }
}

function applyMapping(payload, csvData, mapping, options) {
  const report = {
    ok: true,
    dryRun: !!options.dryRun,
    payloadPath: options.payloadPath,
    csvPath: options.csvPath,
    mappingPath: options.mappingPath,
    localesAdded: [],
    fieldsChanged: [],
    skipped: [],
    unmatchedCsvColumns: [],
    unmappedLabels: [],
    tokenWarnings: [],
    errors: [],
    payloadLocalesPreserved: [],
  };

  const campaign = payload && payload.campaign;
  if (!campaign || !campaign.contents) {
    report.ok = false;
    report.errors.push('Payload must be an object with campaign.contents');
    return { payload, report };
  }

  const originalCampaignId = campaign._id;
  const masterLocale =
    mapping.masterLocale ||
    campaign.master_locale ||
    Object.keys(campaign.contents)[0];

  const labelColumn = mapping.labelColumn || csvData.labelColumn || 'Context';
  const localeAliases = mapping.localeAliases || {};
  const slots = Array.isArray(mapping.slots) ? mapping.slots : [];

  const csvLangHeaders = csvData.headers.filter(
    (h) => h && h.toLowerCase() !== String(labelColumn).toLowerCase()
  );

  const localeByHeader = {};
  for (const header of csvLangHeaders) {
    const resolved = resolveCsvColumnToLocale(header, campaign.contents, localeAliases);
    localeByHeader[header] = resolved;
    if (resolved.via === 'unmatched' && !resolved.willCreate) {
      report.unmatchedCsvColumns.push(header);
    }
  }

  for (const header of csvLangHeaders) {
    const info = localeByHeader[header];
    if (!info || !info.locale) continue;
    if (info.willCreate && !campaign.contents[info.locale]) {
      ensureLocale(campaign.contents, info.locale, masterLocale, report);
    }
  }

  const payloadLocales = Object.keys(campaign.contents);
  report.payloadLocalesPreserved = payloadLocales.filter(
    (loc) => !csvLangHeaders.some((h) => localeByHeader[h]?.locale === loc)
  );

  for (const slot of slots) {
    const slotId = slot.id || slot.csvLabel || JSON.stringify(slot.labelMatch);
    const row = findCsvRow(csvData.rows, slot.labelMatch);
    if (!row) {
      report.unmappedLabels.push({ slot: slotId, reason: 'no_csv_row_for_labelMatch' });
      continue;
    }

    for (const header of csvLangHeaders) {
      const info = localeByHeader[header];
      if (!info?.locale) continue;
      if (!campaign.contents[info.locale]) continue;
      applySlotToLocale(campaign, info.locale, row.values[header], slot, report, slotId);
    }
  }

  if (campaign._id !== originalCampaignId) {
    report.ok = false;
    report.errors.push('campaign._id changed unexpectedly; aborting.');
    campaign._id = originalCampaignId;
  }

  return { payload, report };
}

function defaultOutPath(payloadPath) {
  const dir = path.dirname(payloadPath);
  const base = path.basename(payloadPath, path.extname(payloadPath));
  return path.join(dir, `${base}-filled.json`);
}

function main() {
  const opts = parseArgs(process.argv);
  const payloadPath = path.resolve(opts.payload);
  const csvPath = path.resolve(opts.csv);
  const mappingPath = path.resolve(opts.mapping);
  const outPath = path.resolve(opts.out || defaultOutPath(payloadPath));
  const reportPath = outPath.replace(/\.json$/i, '.report.json');

  const payloadRaw = JSON.parse(fs.readFileSync(payloadPath, 'utf8'));
  const payload = opts.dryRun ? deepClone(payloadRaw) : payloadRaw;
  const csvText = fs.readFileSync(csvPath, 'utf8');
  const mapping = JSON.parse(fs.readFileSync(mappingPath, 'utf8'));

  const csvData = parseCopyCsv(csvText, mapping.labelColumn);
  const { payload: nextPayload, report } = applyMapping(payload, csvData, mapping, {
    dryRun: opts.dryRun,
    payloadPath,
    csvPath,
    mappingPath,
  });

  const reportJson = JSON.stringify(report, null, 2);
  if (opts.dryRun) {
    console.log(reportJson);
    process.exit(report.ok ? 0 : 1);
  }

  if (!report.ok) {
    console.error(reportJson);
    process.exit(1);
  }

  fs.writeFileSync(outPath, JSON.stringify(nextPayload, null, 2), 'utf8');
  fs.writeFileSync(reportPath, reportJson, 'utf8');
  console.log(`Wrote ${outPath}`);
  console.log(`Wrote ${reportPath}`);
  console.log(
    `Changed ${report.fieldsChanged.length} field(s); added locale(s): ${report.localesAdded.join(', ') || 'none'}`
  );
  if (report.tokenWarnings.length) {
    console.warn(`Token warnings: ${report.tokenWarnings.length} (see report)`);
  }
}

main();