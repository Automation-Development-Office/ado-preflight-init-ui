#!/usr/bin/env node
// Generate / verify the factual blocks of docs/components/*.md.
//
//   node scripts/generate-component-docs.mjs          write (creates missing pages, refreshes generated blocks)
//   node scripts/generate-component-docs.mjs --check  fail if any generated block is stale (no writes)
//
// Each page = hand-written prose (kept) + generated blocks between
//   <!-- generated:begin NAME --> ... <!-- generated:end NAME -->
// Generated facts are mined from the code the UI runs and from the bundled
// collection tarball (see scripts/lib/component-doc-data.mjs). Edit prose freely;
// never edit inside a generated block — change the source and regenerate.
import fs from 'node:fs';
import path from 'node:path';
import {
  ROOT, catalogComponentIds, buildComponentModel, operatorFacts, platformLabel, loadCollectionFacts
} from './lib/component-doc-data.mjs';

const COMPONENT_DIR = path.join(ROOT, 'docs', 'components');
const CHECK = process.argv.includes('--check');

/**
 * Preflight must ship environment-agnostic docs. Collection/UI defaults that still
 * look like personal lab infrastructure are never printed — show an empty placeholder.
 */
const LAB_SAMPLE_RE = /(rhlab|\.lab\b|\b192\.168\.\d+\.\d+|\b10\.\d+\.\d+\.\d+|aap-chad|ocp\.(prod|dev)|gitlab-git\.apps|synology-|chad-lab)/i;
const defaultCell = value => (
  LAB_SAMPLE_RE.test(String(value))
    ? '— (empty in Preflight; set for your environment)'
    : code(clip(value))
);

const SECRET_NOTE = '— (secret; never shown)';
const MAX_DEFAULT_ROWS = 30;

const md = value => String(value ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const code = value => {
  const text = String(value ?? '');
  return text ? `\`${text.replace(/`/g, "'")}\`` : '—';
};
const clip = (value, max = 70) => {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

const block = (name, body) => `<!-- generated:begin ${name} -->\n${body.trim()}\n<!-- generated:end ${name} -->`;

const KIND_LABEL = {
  app: 'Catalog component',
  option: 'OpenShift configuration option',
  group: 'Platform selector'
};

function statusText(model) {
  if (model.underConstruction) {
    return '**Under Construction** — backend automation is not wired end to end in this build. You can select it, but it is not executable.';
  }
  if (model.validator) {
    return '**Ready / Attention Needed** — a required-field validator exists. The Step 4 badge shows **Attention Needed** until the required fields below are filled, then **Ready**.';
  }
  return '**Not validated** — the UI has no required-field validator for this component yet. Selection and Bootstrap still work; the badge cannot certify readiness.';
}

function atAGlance(m) {
  const lines = [
    '## At a glance',
    '',
    `- **Catalog name:** ${m.label} (${code(m.id)})`,
    `- **Type:** ${KIND_LABEL[m.kind]} · Step 4 category **${m.category}**`,
    `- **Offered under:** ${m.platforms.length ? m.platforms.map(platformLabel).join(', ') : 'selected from the Step 1 platform list'}`,
    `- **Readiness badge:** ${statusText(m)}`,
    `- **Bundled collection:** ${code(`infra.automation_development_office ${m.collection.replace(/^.*-(\d[\d.]*)\.tar\.gz$/, '$1')}`)} (the collection Preflight Init executes)`
  ];
  return block('at-a-glance', lines.join('\n'));
}

function requiredFields(m) {
  const lines = ['## Required fields', ''];
  if (m.underConstruction) {
    lines.push('Not applicable — this component is Under Construction.');
  } else if (!m.validator) {
    lines.push(
      'The UI has no required-field validator for this component, so it cannot tell you which fields are required.',
      'Use the **Field reference** below and the collection role README listed under **What runs**.'
    );
  } else if (!m.requiredLabels.length) {
    lines.push(
      'With the default form values this component is **Ready**: no field is missing.',
      'Enabling options can add required fields; the Step 4 badge lists whatever is currently missing.'
    );
  } else {
    lines.push(
      'With the default form values the Step 4 validator reports these fields as missing (**Attention Needed**).',
      'Enabling options can add more; the badge always lists the current gaps.',
      ''
    );
    m.requiredLabels.forEach(label => lines.push(`- ${label}`));
  }
  return block('required-fields', lines.join('\n'));
}

function fieldReference(m) {
  const lines = ['## Field reference', ''];
  if (m.fields.length) {
    lines.push(
      'Labelled inputs on this component\'s form, with the help text the UI shows next to them and the form default.',
      '',
      '| Field | Preflight JSON path | Default | Required now | Help shown in the UI |',
      '| --- | --- | --- | --- | --- |'
    );
    m.fields.forEach(f => {
      const def = f.secret ? SECRET_NOTE : (f.default === '' ? '—' : defaultCell(f.default));
      lines.push(`| ${md(f.label)} | ${code(f.path)} | ${def} | ${f.requiredNow ? 'Yes' : 'No'} | ${md(clip(f.help, 160)) || '—'} |`);
    });
  } else {
    lines.push('No labelled text inputs for this component were found in the form source.');
  }
  if (m.formKeyRows.length) {
    lines.push(
      '',
      '**Other form-state keys** (set by checkboxes, selects, lists, or filled in automatically). They are saved in the preflight JSON under the paths shown.',
      '',
      '| Preflight JSON path | Default |',
      '| --- | --- |'
    );
    m.formKeyRows.forEach(row => {
      const def = row.secret ? SECRET_NOTE : (row.default === '' ? '—' : defaultCell(row.default));
      lines.push(`| ${code(row.path)} | ${def} |`);
    });
  }
  return block('field-reference', lines.join('\n'));
}

function options(m) {
  if (!m.options.length) return '';
  const lines = [
    '## Options',
    '',
    `Checkboxes saved under \`component_options.${m.id}\` in the preflight JSON:`,
    ''
  ];
  m.options.forEach(o => lines.push(`- ${o.label} (${code(o.id)})`));
  return block('options', lines.join('\n'));
}

function collectionDefaults(m) {
  const d = m.collectionDefaults || {};
  const keys = Object.keys(d);
  if (!m.defaultsKey) return '';
  const lines = [
    '## Collection defaults',
    '',
    `Values the bundled collection resolves for \`${m.defaultsKey}\` (\`components_defaults\` in the \`bootstrap_resolve_component\` role) when nothing else sets them. Secrets are never listed.`,
    ''
  ];
  const scalars = keys
    .filter(k => ['string', 'number', 'boolean'].includes(typeof d[k]))
    .filter(k => !/password|token|secret|credential|private_key|api_key|passphrase|_crt$|_key$/i.test(k))
    .sort();
  const complex = keys.filter(k => !['string', 'number', 'boolean'].includes(typeof d[k])).sort();
  if (scalars.length) {
    lines.push('| Variable | Default |', '| --- | --- |');
    scalars.slice(0, MAX_DEFAULT_ROWS).forEach(k => lines.push(`| ${code(k)} | ${d[k] === '' ? '—' : defaultCell(d[k])} |`));
    if (scalars.length > MAX_DEFAULT_ROWS) {
      lines.push('', `${scalars.length - MAX_DEFAULT_ROWS} more scalar defaults are in \`components_defaults.yml\` in the collection.`);
    }
  }
  if (complex.length) {
    lines.push('', `Structured defaults (lists/maps): ${complex.map(k => code(k)).join(', ')}.`);
  }
  if (!scalars.length && !complex.length) lines.push('The collection defines no defaults for this key.');
  return block('collection-defaults', lines.join('\n'));
}

function connectivity(m) {
  const op = operatorFacts(m);
  const lines = [
    '## Connected and disconnected',
    '',
    'Step 1 **Deployment Connectivity** (`connected` or `disconnected`) is recorded once for the whole run. In this UI it controls whether public Ansible Galaxy can be selected in Step 3; it does not change this component\'s form.'
  ];
  if (op) {
    lines.push(
      '',
      `This component installs the operator ${code(op.name)}${op.channel ? ` from channel ${code(op.channel)}` : ''}${op.source ? ` using catalog source ${code(op.source)}${op.sourceNamespace ? ` in ${code(op.sourceNamespace)}` : ''}` : ''}${op.namespace ? `, subscribed in namespace ${code(op.namespace)}` : ''}.`,
      'On a disconnected cluster that catalog source (and the images it references) must already be mirrored and available; ADO does not mirror content for you.'
    );
  } else if (m.defaultsKey && Object.keys(m.collectionDefaults).length) {
    lines.push('', 'The collection defaults for this component do not name an operator subscription. Check the role README for any image or package sources it needs.');
  } else {
    lines.push('', 'No operator subscription is recorded for this component in the collection defaults. Check the role README for any image, package, or content sources it needs.');
  }
  return block('connectivity', lines.join('\n'));
}

function whatRuns(m) {
  const lines = ['## What runs', ''];
  if (m.jts.length) {
    lines.push(
      'Controller job templates the bundled collection maps to this component. Bootstrap generates the templates whose map key is part of your selection (options can add keys).',
      ''
    );
    if (m.jts.length > 12) {
      lines.push(`${m.jts.length} job templates (listed by file name, without \`.jt.yml\`):`, '');
      m.jts.forEach(j => lines.push(`- ${code(j.file)}`));
    } else {
      lines.push('| Job template | Playbook seed | Roles |', '| --- | --- | --- |');
      const roleFor = pb => (loadCollectionFacts().playbook_roles?.[pb] || [])
        .filter(r => !['bootstrap_resolve_component', 'ocp_namespace', 'ocp_operatorgroups', 'ocp_operator_subscription', 'ocp_wait_operator', 'ocp_wait_pods', 'ocp_operator_defaults'].includes(r));
      m.jts.forEach(j => {
        lines.push(`| ${md(j.name || j.file)} | ${code(j.playbook)} | ${roleFor(j.playbook).map(r => code(r)).join(', ') || '—'} |`);
      });
    }
  } else if (m.playbooks.length) {
    lines.push('Playbook seeds shipped for this component:', '');
    m.playbooks.forEach(p => lines.push(`- ${code(p)}`));
  } else if (m.kind === 'group') {
    lines.push(
      'This is a platform selector. It maps to no job template of its own; the apps and options you pick under it do (see their pages).'
    );
  } else {
    lines.push('The bundled collection maps no job template or playbook seed to this component id. Nothing is generated for it by Bootstrap in this release.');
  }
  if (m.roles.length) {
    lines.push('', `Roles used (collection ${m.collection.replace(/^.*-(\d[\d.]*)\.tar\.gz$/, '$1')}): ${m.roles.map(r => code(r)).join(', ')}. Each role's README is in the bundle: search the role name in **Documentation**.`);
  }
  if (m.externalRoles?.length) {
    lines.push('', `Called but not shipped in this collection (no README is bundled for them): ${m.externalRoles.map(r => code(r)).join(', ')}. The playbook seed calls them, but this collection's \`roles/\` folder does not contain them, so the Controller job needs them from the execution environment or another collection.`);
  }
  return block('what-runs', lines.join('\n'));
}

const DEFAULT_TEXT = {
  purpose: id => `Use this page to understand what selecting **${id}** does in Preflight Init and what you must provide. The facts below are generated from the UI source and the bundled collection; the text between them is maintained by hand.`,
  prerequisites: [
    '- Step 1 complete (environment, platform, vault password) and Step 2 Git settings if you generate a repository.',
    '- Connection details for the platform this component targets are set in Step 3 (for example the OpenShift API URL and token).'
  ].join('\n'),
  happens: [
    'Run from Step 6 (**Run Bootstrap**). Bootstrap writes `group_vars`, playbook seeds, and — when you are Using AAP — the Controller objects for the job templates under **What runs**. It does **not** launch those job templates; you run them from Controller (or, with Not using AAP, from the generated playbooks in Step 6).'
  ].join('\n'),
  verify: [
    '- Step 6: Bootstrap status is complete and the PLAY RECAP shows no failures.',
    '- Using AAP: after the Git push and a Controller project sync, the job templates listed under **What runs** exist in Controller.',
    '- The component itself is verified only after you run its job template or playbook; Bootstrap generation alone does not install it.'
  ].join('\n'),
  troubleshooting: [
    '- Step 4 badge shows **Attention Needed**: open the missing field from the badge list.',
    '- Bootstrap failed: see [Bootstrap execution](../preflight-user-guide/bootstrap-execution.md) and [Troubleshooting](../preflight-user-guide/troubleshooting.md), or ask the Assistant with the error line.'
  ].join('\n')
};

function frontmatter(m) {
  const keywords = [
    m.label.toLowerCase(), m.id, m.longName.toLowerCase(),
    ...m.roles, ...m.platforms.map(p => platformLabel(p).toLowerCase())
  ];
  return [
    '---',
    `title: ${m.label}`,
    `component: ${m.id}`,
    `keywords: ${[...new Set(keywords)].join(', ')}`,
    '---'
  ].join('\n');
}

function status(m) {
  return block('status', ['## Implementation status', '', statusText(m)].join('\n'));
}

function newPage(m) {
  const sections = [
    frontmatter(m),
    `# ${m.label}\n<!-- help-id: component.${m.id} -->`,
    `${m.description}.`,
    atAGlance(m),
    `## Purpose\n\n${DEFAULT_TEXT.purpose(m.label)}`,
    `## Prerequisites\n\n${DEFAULT_TEXT.prerequisites}`,
    requiredFields(m),
    fieldReference(m),
    options(m),
    collectionDefaults(m),
    connectivity(m),
    whatRuns(m),
    `## What happens on run\n\n${DEFAULT_TEXT.happens}`,
    `## Verify\n\n${DEFAULT_TEXT.verify}`,
    `## Troubleshooting\n\n${DEFAULT_TEXT.troubleshooting}`,
    status(m)
  ];
  return `${sections.filter(Boolean).join('\n\n')}\n`;
}

const GENERATED = {
  'at-a-glance': atAGlance,
  'required-fields': requiredFields,
  'field-reference': fieldReference,
  options,
  'collection-defaults': collectionDefaults,
  connectivity,
  'what-runs': whatRuns,
  status
};

function refresh(existing, m) {
  let next = existing;
  Object.entries(GENERATED).forEach(([name, render]) => {
    const re = new RegExp(`<!-- generated:begin ${name} -->[\\s\\S]*?<!-- generated:end ${name} -->`);
    const fresh = render(m);
    if (re.test(next)) {
      next = next.replace(re, () => fresh);
    }
  });
  return next;
}

function indexPage(models) {
  const byCategory = {};
  models.forEach(m => { (byCategory[m.category] = byCategory[m.category] || []).push(m); });
  const lines = [
    '---',
    'title: Component guides',
    'keywords: components, component catalog, step 4, component documentation, readiness',
    '---',
    '',
    '# Component guides',
    '<!-- help-id: components.index -->',
    '<!-- This file is fully generated by scripts/generate-component-docs.mjs. Do not edit. -->',
    '',
    'One page per Step 4 catalog entry. Each page says what the component does, what you must fill in, defaults, what Bootstrap generates, how to verify it, and its implementation status. Facts on these pages are generated from the UI source and the bundled collection; prose is maintained by hand.',
    '',
    'Pages are reachable from the **Docs** and **What does this do?** links on every Step 4 component row and from the **?** help beside form fields. Status wording matches the Step 4 badge: **Ready**, **Attention Needed**, **Not validated**, **Under Construction**. See [Readiness status](../preflight-user-guide/components.md#readiness-status).',
    ''
  ];
  Object.keys(byCategory).sort().forEach(category => {
    lines.push(`## ${category}`, '', '| Component | Id | Badge | Page |', '| --- | --- | --- | --- |');
    byCategory[category].sort((a, b) => a.label.localeCompare(b.label)).forEach(m => {
      const badge = m.underConstruction ? 'Under Construction' : (m.validator ? 'Ready / Attention Needed' : 'Not validated');
      lines.push(`| ${md(m.label)} | ${code(m.id)} | ${badge} | [${md(m.label)}](${m.id}.md) |`);
    });
    lines.push('');
  });
  return `${lines.join('\n')}\n`;
}

function main() {
  fs.mkdirSync(COMPONENT_DIR, { recursive: true });
  const ids = catalogComponentIds();
  const models = ids.map(buildComponentModel);
  const stale = [];
  const created = [];
  const updated = [];

  models.forEach(m => {
    const file = path.join(COMPONENT_DIR, `${m.id}.md`);
    if (!fs.existsSync(file)) {
      if (CHECK) { stale.push(`${m.id}.md (missing)`); return; }
      fs.writeFileSync(file, newPage(m));
      created.push(m.id);
      return;
    }
    const existing = fs.readFileSync(file, 'utf8');
    const next = refresh(existing, m);
    if (next !== existing) {
      if (CHECK) stale.push(`${m.id}.md`);
      else { fs.writeFileSync(file, next); updated.push(m.id); }
    }
  });

  // Index page is fully generated.
  const indexFile = path.join(COMPONENT_DIR, 'README.md');
  const indexText = indexPage(models);
  const currentIndex = fs.existsSync(indexFile) ? fs.readFileSync(indexFile, 'utf8') : '';
  if (indexText !== currentIndex) {
    if (CHECK) stale.push('README.md');
    else { fs.writeFileSync(indexFile, indexText); updated.push('README'); }
  }

  // Orphans: pages that no longer match a catalog id.
  const wanted = new Set([...ids, 'README']);
  fs.readdirSync(COMPONENT_DIR)
    .filter(f => f.endsWith('.md') && !wanted.has(f.replace(/\.md$/, '')))
    .forEach(f => stale.push(`${f} (no catalog component with this id)`));

  if (CHECK) {
    if (stale.length) {
      console.error(`Component docs are out of date:\n  - ${stale.join('\n  - ')}\nRun: node scripts/generate-component-docs.mjs`);
      process.exit(1);
    }
    console.log(`Component docs are current (${ids.length} pages).`);
    return;
  }
  console.log(`Created ${created.length}, refreshed ${updated.length}, total ${ids.length} component pages.`);
}

main();
