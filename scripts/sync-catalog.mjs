#!/usr/bin/env node
// Gera app/public/catalog.json a partir do catálogo do swgt.io.
// Uso: node scripts/sync-catalog.mjs [--skills]
//   --skills  também busca as habilidades de cada monstro (955 páginas;
//             lento, rode só de vez em quando e commite o resultado).
// Sem --skills, as habilidades já gravadas no catálogo são mantidas.
// Miniaturas NÃO são baixadas: o app carrega direto do CDN do swgt.io.
// A miniatura do Fire Slime (12202) é bloqueada e nunca referenciada.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyMultiplierFixes } from "./multiplier-fixes.mjs";

const CATALOG_URL = "https://swgt.io/controllers/tools/monsterCatalog?displayAs=GRID";
const CDN = "https://do9d4mpqk497d.cloudfront.net/common/images";
const BLOCKED_ICON_IDS = new Set([12202]);
const UA = "Mozilla/5.0 (compatible; SiegeFormations/1.0)";
const outPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "app",
  "public",
  "catalog.json",
);

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&rsquo;/g, "’")
    .replace(/&middot;/g, "·")
    .replace(/&ordm;/g, "º")
    .replace(/&ndash;/g, "–")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

function stripTags(s) {
  return decodeEntities(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

async function fetchText(url) {
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`swgt.io respondeu ${res.status} em ${url}`);
  return res.text();
}

function parseCatalog(html) {
  const chunks = html.split("imageContainer swgt-monster-tile").slice(1);
  const out = [];
  const grab = (chunk, re) => {
    const m = chunk.match(re);
    return m?.[1] ? decodeEntities(m[1]).trim() : null;
  };
  for (const chunk of chunks) {
    const name = grab(chunk, /data-monstername="([^"]+)"/);
    const element = grab(chunk, /data-monsterelement="([^"]+)"/);
    const cid = grab(chunk, /\/monsterSearch\/\?com2usID=(\d+)/);
    const iconFile = grab(chunk, /monsters36\/(unit_icon_[^"]+\.png)/);
    if (!name || !element || !cid || !iconFile) continue;
    const leader = grab(chunk, /Leader Skill:<\/strong>&nbsp;([^<]+)/);
    const leaderIconFile = grab(chunk, /leader_skills36\/([^']+\.png)/);
    const id = Number(cid);
    out.push({
      id,
      name,
      family: grab(chunk, /data-monsterunawakenedname="([^"]*)"/) ?? "",
      element,
      stars: Number(grab(chunk, /data-monsternaturalstars="([^"]+)"/) ?? 0),
      archetype: grab(chunk, /archetype(\w+)/) ?? "",
      iconFile: BLOCKED_ICON_IDS.has(id) ? null : iconFile,
      leaderSkill: leader && leader !== "None" ? leader : null,
      leaderIconUrl: leaderIconFile ? `${CDN}/leader_skills/${leaderIconFile}` : null,
    });
  }
  return out;
}

/** Valor de uma seção do card da habilidade ("multiplier", "scales"); null se não há. */
function sectionValue(chunk, section) {
  const re = new RegExp(`monster-${section}-section">[\\s\\S]*?monster-skill-meta-value[^>]*>([\\s\\S]*?)</div>`);
  const value = chunk.match(re)?.[1];
  return (value && stripTags(value)) || null;
}

async function fetchSkills(monster) {
  const html = await fetchText(`https://swgt.io/monsterSearch/?com2usID=${monster.id}`);
  const chunks = html.split('class="monster-skill-card monster-skill-card-compact"').slice(1);
  const skills = [];
  for (const chunk of chunks) {
    const name = chunk.match(/skill-name[^>]*>([\s\S]*?)<\/div>/)?.[1];
    const desc = chunk.match(/skill-description[^>]*>([\s\S]*?)<\/div>/)?.[1];
    const icon = chunk.match(/skills\/([^"]+\.png)/)?.[1];
    if (!name || !stripTags(name)) continue;
    skills.push({
      // O site repete o selo: "Nome (Passive) Passive".
      name: stripTags(name).replace(/\(Passive\) Passive$/, "(Passive)"),
      description: desc ? stripTags(desc) : "",
      iconUrl: icon ? `${CDN}/skills/${icon}` : null,
      // Ganho de cada nível a partir do 2 (nível máximo = levelUps.length + 1).
      levelUps: [...chunk.matchAll(/monster-skillup-text[^>]*>([\s\S]*?)<\/span>/g)].map((m) =>
        stripTags(m[1]),
      ),
      multiplier: sectionValue(chunk, "multiplier"),
      scalesWith: sectionValue(chunk, "scales"),
    });
  }
  return skills;
}

const withSkills = process.argv.includes("--skills");
const html = await fetchText(CATALOG_URL);
const monsters = parseCatalog(html);
if (monsters.length < 100) {
  throw new Error(`Catálogo suspeito: só ${monsters.length} monstros. Nada foi gravado.`);
}
monsters.sort((a, b) => a.element.localeCompare(b.element) || a.name.localeCompare(b.name));

// Parte das habilidades já gravadas: nada se perde se o swgt.io falhar.
const previous = await readFile(outPath, "utf8").then(JSON.parse, () => ({ monsters: [] }));
const previousSkills = new Map(previous.monsters.map((m) => [m.id, m.skills]));
for (const monster of monsters) monster.skills = previousSkills.get(monster.id) ?? [];

if (withSkills) {
  let done = 0;
  const failed = [];
  const queue = [...monsters];
  async function worker() {
    while (queue.length) {
      const monster = queue.shift();
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const skills = await fetchSkills(monster);
          if (skills.length === 0) throw new Error("nenhuma habilidade na página");
          monster.skills = skills;
          break;
        } catch (e) {
          if (attempt === 3) failed.push(`${monster.id} ${monster.name}: ${e.message}`);
          else await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
        }
      }
      if (++done % 100 === 0) console.log(`habilidades: ${done}/${monsters.length}`);
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  for (const warning of applyMultiplierFixes(monsters)) console.warn(warning);
  if (failed.length) console.warn(`Sem atualizar (${failed.length}):\n${failed.join("\n")}`);
}

await mkdir(dirname(outPath), { recursive: true });
await writeFile(
  outPath,
  JSON.stringify({ generatedAt: new Date().toISOString(), source: "swgt.io", monsters }) + "\n",
);
console.log(`catalog.json: ${monsters.length} monstros${withSkills ? " (com habilidades)" : ""}`);
