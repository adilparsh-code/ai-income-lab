import fs from 'node:fs';

const file = process.argv[2] ?? 'npm-audit.json';
const report = JSON.parse(fs.readFileSync(file, 'utf8'));
const metadata = report.metadata?.vulnerabilities ?? {};
console.log('npm audit severity totals:', JSON.stringify(metadata));
for (const [name, item] of Object.entries(report.vulnerabilities ?? {})) {
  const v = item;
  console.log(JSON.stringify({
    package: name, severity: v.severity, isDirect: v.isDirect,
    range: v.range, fixAvailable: v.fixAvailable, effects: v.effects,
    via: (v.via ?? []).map(x => typeof x === 'string' ? x : ({
      name: x.name, title: x.title, url: x.url, range: x.range, cvss: x.cvss, cwe: x.cwe,
    })),
  }));
}
