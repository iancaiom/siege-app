// Camada de dados da versão GitHub Pages.
//
// - Catálogo de monstros: arquivo estático `catalog.json` gerado no build a
//   partir do swgt.io (scripts/sync-catalog.mjs). Miniaturas são carregadas
//   direto do CDN do swgt.io; a do Fire Slime (12202) continua bloqueada.
// - Dados do app (jogadores, formações, counters, anotações): arquivo
//   versionado `data/db.json` no repositório, lido/gravado pela GitHub
//   Contents API com o token pessoal do usuário (só no localStorage dele).
// - Prints de runas/artefatos e print de origem: arquivos em `data/prints/`
//   no repositório, via Contents API (base64).
// - Cadastro de formação é manual: o player seleciona os 3 monstros no
//   catálogo. Um print da tela Teste pode ser anexado como referência
//   visual (recortado no lado certo do VS), sem identificação automática.

export interface Settings {
  owner: string;
  repo: string;
  branch: string;
  token: string;
}

const SETTINGS_KEY = "siege-github-settings";
const DB_PATH = "data/db.json";
const BLOCKED_ICON_IDS = new Set([12202]); // Fire Slime: nunca exibir/rebaixar
const CDN = "https://do9d4mpqk497d.cloudfront.net/common/images";

export function defaultSettings(): Settings {
  return {
    owner: "redstar-siege",
    repo: "summoners-war-siege",
    branch: "main",
    token: "",
  };
}

export function loadSettings(): Settings {
  const fallback = defaultSettings();
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return {
      owner: parsed.owner ?? fallback.owner,
      repo: parsed.repo ?? fallback.repo,
      branch: parsed.branch ?? fallback.branch,
      token: parsed.token ?? fallback.token,
    };
  } catch {
    return fallback;
  }
}

export function saveSettings(settings: Settings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

// ---------------------------------------------------------------- tipos

export interface Skill {
  name: string;
  description: string;
  iconUrl: string | null;
  /** Ganho de cada nível a partir do 2; vazio se a habilidade não sobe. */
  levelUps?: string[];
  /** Fórmula do swgt.io, ex.: "1.8*{ATK} + 2.7*{DEF}"; null se não causa dano. */
  multiplier?: string | null;
  scalesWith?: string | null;
  /** Ressalva sobre a fórmula (ver scripts/multiplier-fixes.mjs). */
  multiplierNote?: string;
}

export interface Monster {
  id: number;
  name: string;
  family: string;
  element: string;
  stars: number;
  archetype: string;
  iconUrl: string | null;
  leaderSkill: string | null;
  skills?: Skill[];
  leaderIconUrl?: string | null;
}

/**
 * Posição livre da formação ("qualquer monstro"). Fica gravada como id 0 em
 * `monsterIds` e pode se repetir; não faz parte do catálogo.
 */
export const ANY_MONSTER: Monster = {
  id: 0,
  name: "Qualquer",
  family: "",
  element: "Any",
  stars: 0,
  archetype: "",
  iconUrl: null,
  leaderSkill: null,
};

/** Regras de uma posição "qualquer monstro": quem não serve e uma observação. */
export interface SlotRule {
  exceptIds: number[];
  note: string;
}

/** Uma entrada por posição; null se o monstro é fixo ou não há regra. */
export type SlotRules = (SlotRule | null)[];

/** Só posições livres têm regra; descarta as vazias e as que sobraram de edições. */
export function cleanSlotRules(monsterIds: number[], rules?: SlotRules): SlotRules {
  return monsterIds.map((id, i) => {
    const rule = rules?.[i];
    if (id !== ANY_MONSTER.id || !rule) return null;
    const exceptIds = [...new Set(rule.exceptIds)];
    const note = rule.note.trim();
    return exceptIds.length || note ? { exceptIds, note } : null;
  });
}

interface DbPlayer { id: number; name: string; createdAt: string }
interface DbFormation {
  id: number;
  kind: "defense" | "counter";
  monsterIds: number[];
  slotRules?: SlotRules;
  notes: string;
  createdAt: string;
  createdByPlayerId: number | null;
  sourcePrintPath: string | null;
  targetIds: number[];
}
interface DbPrint {
  id: number;
  formationId: number;
  playerId: number | null;
  contextDefenseId: number | null;
  position: number;
  slot: string;
  path: string;
}
interface DbRuneNote {
  formationId: number;
  playerId: number;
  contextDefenseId: number | null;
  notes: string;
}
/** Foco dos artefatos de um monstro, escrito pelo jogador; vale por conjunto, como os prints. */
export interface ArtifactNote {
  formationId: number;
  playerId: number;
  contextDefenseId: number | null;
  position: number;
  /** Artefato de elemento. */
  element: string;
  /** Artefato de tipo. */
  type: string;
}
/** Voto de um jogador no Guia de Dupes; um por jogador e monstro. */
export interface DupeVote {
  monsterId: number;
  playerId: number;
  worth: boolean;
  /** Quantos dupes valem a pena; null quando não vale. */
  count: number | null;
}

export const MAX_DUPES = 20;

interface Db {
  version: 1;
  nextPlayerId: number;
  nextFormationId: number;
  nextPrintId: number;
  players: DbPlayer[];
  formations: DbFormation[];
  prints: DbPrint[];
  runeNotes: DbRuneNote[];
  dupeVotes: DupeVote[];
  artifactNotes: ArtifactNote[];
}

const EMPTY_DB: Db = {
  version: 1,
  nextPlayerId: 1,
  nextFormationId: 1,
  nextPrintId: 1,
  players: [],
  formations: [],
  prints: [],
  runeNotes: [],
  dupeVotes: [],
  artifactNotes: [],
};

export interface State {
  players: {
    id: number; name: string; createdAt: string;
    printCount: number; formationCount: number;
  }[];
  monsters: Monster[];
  formations: {
    id: number;
    kind: "defense" | "counter";
    monsterIds: number[];
    slotRules: SlotRules;
    notes: string;
    createdAt: string;
    createdByPlayerId: number | null;
    sourcePrintUrl: string | null;
    targetIds: number[];
    counterIds: number[];
    prints: {
      position: number; slot: string; url: string;
      playerId: number | null; contextDefenseId: number | null;
    }[];
    runeNotes: DbRuneNote[];
    artifactNotes: ArtifactNote[];
  }[];
  dupeVotes: DupeVote[];
  catalog: { total: number; iconsReady: number };
  storage: { configured: boolean; readOnly: boolean; message: string };
}

export type ApiResponse<T, K extends keyof T> = T[K] extends (
  ...args: never[]
) => Promise<infer R> ? R : never;

// ---------------------------------------------------------------- GitHub

function ghHeaders(settings: Settings): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (settings.token) headers.Authorization = `Bearer ${settings.token}`;
  return headers;
}

function contentsUrl(settings: Settings, path: string): string {
  return `https://api.github.com/repos/${settings.owner}/${settings.repo}/contents/${path}`;
}

function ghError(status: number, context: string): Error {
  if (status === 401 || status === 403) {
    return new Error(
      `${context}: o GitHub recusou o acesso (${status}). Confira o token em Configurações — ele precisa ser fine-grained, só para este repositório, com permissão Contents: Read and write. Se você entrou por convite, peça um link novo a quem te convidou.`,
    );
  }
  if (status === 404) {
    return new Error(
      `${context}: não encontrei o arquivo/repositório (404). Se o repositório é privado, é preciso colar o token em Configurações; confira também dono, nome do repositório e branch.`,
    );
  }
  if (status === 409 || status === 422) {
    return new Error(`${context}: conflito de versão no GitHub (${status}). Recarregue e tente de novo.`);
  }
  return new Error(`${context}: o GitHub respondeu ${status}. Tente de novo em instantes.`);
}

function b64ToText(b64: string): string {
  const bin = atob(b64.replace(/\n/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function textToB64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

interface RemoteFile { sha: string; contentBase64: string }

async function getRemoteFile(
  settings: Settings,
  path: string,
): Promise<RemoteFile | null> {
  const res = await fetch(
    `${contentsUrl(settings, path)}?ref=${encodeURIComponent(settings.branch)}`,
    // O GitHub manda cachear esta leitura por 60s; sem revalidar, o app relê a
    // versão antiga (e o SHA antigo) logo depois de salvar.
    { headers: ghHeaders(settings), cache: "no-cache" },
  );
  if (res.status === 404) return null;
  if (!res.ok) throw ghError(res.status, `Lendo ${path}`);
  const json = (await res.json()) as { sha: string; content?: string };
  return { sha: json.sha, contentBase64: json.content ?? "" };
}

async function putRemoteFile(
  settings: Settings,
  path: string,
  contentBase64: string,
  message: string,
  sha?: string,
): Promise<void> {
  if (!settings.token) {
    throw new Error(
      "Para salvar no GitHub, cole seu token em Configurações (engrenagem no topo). Sem token o app só lê.",
    );
  }
  const res = await fetch(contentsUrl(settings, path), {
    method: "PUT",
    headers: { ...ghHeaders(settings), "Content-Type": "application/json" },
    body: JSON.stringify({
      message,
      content: contentBase64,
      branch: settings.branch,
      ...(sha ? { sha } : {}),
    }),
  });
  if (!res.ok) throw ghError(res.status, `Salvando ${path}`);
}

async function deleteRemoteFile(
  settings: Settings,
  path: string,
  message: string,
): Promise<void> {
  if (!settings.token) return;
  const current = await getRemoteFile(settings, path).catch(() => null);
  if (!current) return;
  const res = await fetch(contentsUrl(settings, path), {
    method: "DELETE",
    headers: { ...ghHeaders(settings), "Content-Type": "application/json" },
    body: JSON.stringify({ message, sha: current.sha, branch: settings.branch }),
  });
  if (!res.ok && res.status !== 404) throw ghError(res.status, `Apagando ${path}`);
}

/** Lê o db.json; se não existir ainda, devolve o seed vazio (sha null). */
async function readDb(settings: Settings): Promise<{ db: Db; sha: string | null }> {
  const file = await getRemoteFile(settings, DB_PATH);
  if (!file) return { db: structuredClone(EMPTY_DB), sha: null };
  try {
    const parsed = JSON.parse(b64ToText(file.contentBase64)) as Partial<Db>;
    return {
      db: { ...structuredClone(EMPTY_DB), ...parsed, version: 1 },
      sha: file.sha,
    };
  } catch {
    throw new Error(
      "O arquivo data/db.json do repositório está ilegível (JSON inválido). Corrija ou apague ele no GitHub e tente de novo.",
    );
  }
}

/**
 * Aplica uma mutação ao db.json com retry em conflito de SHA:
 * relê a versão mais nova e reaplica a mutação, até 3 tentativas.
 */
async function mutateDb<T>(
  message: string,
  mutate: (db: Db) => T,
): Promise<T> {
  const settings = loadSettings();
  if (!settings.token) {
    throw new Error(
      "Para salvar no GitHub, cole seu token em Configurações (engrenagem no topo). Sem token o app só lê.",
    );
  }
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    const { db, sha } = await readDb(settings);
    const result = mutate(db);
    try {
      await putRemoteFile(
        settings,
        DB_PATH,
        textToB64(JSON.stringify(db, null, 2) + "\n"),
        message,
        sha ?? undefined,
      );
      return result;
    } catch (e) {
      lastError = e;
      const msg = e instanceof Error ? e.message : "";
      if (!msg.includes("conflito de versão")) throw e;
      // Outra pessoa/aba salvou no meio: relê e reaplica.
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("Não consegui salvar no GitHub depois de 3 tentativas.");
}

// ---------------------------------------------------------------- catálogo

/**
 * 2º despertar (2A): no jogo, o id termina em 31–35 (1º despertar: 11–15).
 * O swgt.io lista só a forma 2A dessas famílias, com o nome sem o "2A".
 */
export function isSecondAwakened(id: number): boolean {
  return id < 1_000_000 && Math.floor((id % 100) / 10) === 3;
}

let catalogCache: Monster[] | null = null;

async function loadCatalog(force = false): Promise<Monster[]> {
  if (catalogCache && !force) return catalogCache;
  const url = `${import.meta.env.BASE_URL}catalog.json`;
  // O Pages manda guardar por 10 min; "no-cache" confere se há versão nova.
  const res = await fetch(url, { cache: force ? "reload" : "no-cache" });
  if (!res.ok) {
    throw new Error(
      "Não consegui carregar o catálogo de monstros (catalog.json). Ele é gerado no build a partir do swgt.io; confira se o deploy do GitHub Pages terminou.",
    );
  }
  const raw = (await res.json()) as {
    monsters: (Omit<Monster, "iconUrl"> & { iconFile: string | null })[];
  };
  catalogCache = raw.monsters.map((m) => ({
    ...m,
    name: isSecondAwakened(m.id) ? `${m.name} 2A` : m.name,
    iconUrl:
      m.iconFile && !BLOCKED_ICON_IDS.has(m.id)
        ? `${CDN}/monsters/${m.iconFile}`
        : null,
  }));
  return catalogCache;
}

// ---------------------------------------------------------------- imagens

const imageUrlCache = new Map<string, string>();

async function printUrl(settings: Settings, path: string): Promise<string> {
  const cached = imageUrlCache.get(path);
  if (cached) return cached;
  const res = await fetch(
    `${contentsUrl(settings, path)}?ref=${encodeURIComponent(settings.branch)}`,
    {
      headers: { ...ghHeaders(settings), Accept: "application/vnd.github.raw" },
      cache: "no-cache", // um print trocado mantém o mesmo endereço
    },
  );
  if (!res.ok) return "";
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  imageUrlCache.set(path, url);
  return url;
}

/** Identidade da formação: ignora a ordem do 2º/3º; exceções diferentes = outra formação. */
function canonicalKey(f: { monsterIds: number[]; slotRules?: SlotRules }): string {
  const rules = cleanSlotRules(f.monsterIds, f.slotRules);
  const [leader = "", ...rest] = f.monsterIds.map((id, i) =>
    [id, ...(rules[i]?.exceptIds ?? []).sort((a, b) => a - b)].join("!"),
  );
  return [leader, ...rest.sort()].join("|");
}

function playerNameKey(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim();
}

function validateMonsterIds(monsters: Monster[], ids: number[]): void {
  if (ids.length !== 3) throw new Error("Escolha os 3 monstros da formação.");
  const chosen = ids.filter((id) => id !== ANY_MONSTER.id);
  if (chosen.length === 0) throw new Error("Escolha pelo menos 1 monstro; os outros podem ser “qualquer monstro”.");
  if (new Set(chosen).size !== chosen.length) throw new Error("Os monstros escolhidos precisam ser diferentes.");
  const known = new Set(monsters.map((m) => m.id));
  if (chosen.some((id) => !known.has(id))) {
    throw new Error("Um dos monstros não está no catálogo do swgt.io.");
  }
}

// ---------------------------------------------------------------- print de referência

export interface IconBox { x: number; y: number; w: number; h: number }

/**
 * Caixas estimadas dos ícones na tela Teste/VS (proporções do layout do
 * jogo), usadas só para recortar o lado certo do print de referência e
 * mostrar ampliado ao lado da seleção manual: counter = 3 à esquerda do
 * VS, defesa = 3 à direita. Nenhuma identificação automática é feita.
 */
export function vsIconBoxes(kind: "defense" | "counter"): IconBox[] {
  const y = 0.245;
  const w = 0.072;
  const h = 0.155;
  const left = [0.155, 0.238, 0.321];
  const right = [0.608, 0.691, 0.774];
  return (kind === "counter" ? left : right).map((x) => ({ x, y, w, h }));
}

// ---------------------------------------------------------------- API

export const api = {
  async getState(_args: Record<string, never>): Promise<State> {
    const settings = loadSettings();
    const monsters = await loadCatalog();
    let db: Db = structuredClone(EMPTY_DB);
    let message = "";
    try {
      db = (await readDb(settings)).db;
    } catch (e) {
      message = e instanceof Error ? e.message : "Não consegui ler os dados do GitHub.";
      if (settings.token) throw e;
    }
    const formations = await Promise.all(
      [...db.formations]
        .sort((a, b) => b.id - a.id)
        .map(async (f) => ({
          id: f.id,
          kind: f.kind,
          monsterIds: f.monsterIds,
          slotRules: cleanSlotRules(f.monsterIds, f.slotRules),
          notes: f.notes,
          createdAt: f.createdAt,
          createdByPlayerId: f.createdByPlayerId,
          sourcePrintUrl: f.sourcePrintPath
            ? await printUrl(settings, f.sourcePrintPath)
            : null,
          targetIds: f.targetIds,
          counterIds: db.formations
            .filter((c) => c.kind === "counter" && c.targetIds.includes(f.id))
            .map((c) => c.id),
          prints: await Promise.all(
            db.prints
              .filter((p) => p.formationId === f.id)
              .map(async (p) => ({
                position: p.position,
                slot: p.slot,
                url: await printUrl(settings, p.path),
                playerId: p.playerId,
                contextDefenseId: p.contextDefenseId,
              })),
          ),
          runeNotes: db.runeNotes.filter((n) => n.formationId === f.id),
          artifactNotes: db.artifactNotes.filter((n) => n.formationId === f.id),
        })),
    );
    return {
      players: db.players.map((p) => ({
        id: p.id,
        name: p.name,
        createdAt: p.createdAt,
        printCount: db.prints.filter((pr) => pr.playerId === p.id).length,
        formationCount: db.formations.filter((f) => f.createdByPlayerId === p.id).length,
      })),
      monsters,
      formations,
      dupeVotes: db.dupeVotes,
      catalog: { total: monsters.length, iconsReady: monsters.length },
      storage: {
        configured: Boolean(settings.token),
        readOnly: !settings.token,
        message,
      },
    };
  },

  async syncCatalog(_args: Record<string, never>): Promise<{ total: number }> {
    const monsters = await loadCatalog(true);
    return { total: monsters.length };
  },

  async syncIcons(_args: { limit: number }): Promise<{
    downloaded: number; failed: number; remaining: number;
  }> {
    // Miniaturas vêm direto do CDN do swgt.io; nada para baixar.
    return { downloaded: 0, failed: 0, remaining: 0 };
  },

  async getMonsterDetail(args: { com2usId: number }): Promise<{
    leaderSkill: string | null;
    leaderIconUrl: string | null;
    skills: Skill[];
  }> {
    const monsters = await loadCatalog();
    const monster = monsters.find((m) => m.id === args.com2usId);
    if (!monster) throw new Error("Monstro não encontrado no catálogo.");
    return {
      leaderSkill: monster.leaderSkill,
      leaderIconUrl: monster.leaderIconUrl ?? null,
      skills: monster.skills ?? [],
    };
  },

  async createFormation(args: {
    kind: "defense" | "counter";
    monsterIds: number[];
    slotRules: SlotRules;
    notes: string;
    targetDefenseIds: number[];
    createdByPlayerId: number | null;
    sourcePrint?: { dataBase64: string; mimeType: string };
  }): Promise<{ id: number; duplicate: boolean }> {
    const monsters = await loadCatalog();
    validateMonsterIds(monsters, args.monsterIds);
    const result = await mutateDb(
      `Cadastrar ${args.kind === "defense" ? "defesa" : "counter"} no app de Siege`,
      (db) => {
        const key = canonicalKey(args);
        const existing = db.formations.find(
          (f) => f.kind === args.kind && canonicalKey(f) === key,
        );
        if (existing) {
          if (args.kind === "counter") {
            for (const targetId of args.targetDefenseIds) {
              if (!existing.targetIds.includes(targetId)) existing.targetIds.push(targetId);
            }
          }
          return { id: existing.id, duplicate: true, hasSource: Boolean(existing.sourcePrintPath) };
        }
        if (args.kind === "counter") {
          const valid = args.targetDefenseIds.filter((id) =>
            db.formations.some((f) => f.id === id && f.kind === "defense"),
          );
          if (valid.length === 0) throw new Error("Ligue o counter a pelo menos uma defesa alvo.");
          args = { ...args, targetDefenseIds: valid };
        }
        const formation: DbFormation = {
          id: db.nextFormationId++,
          kind: args.kind,
          monsterIds: args.monsterIds,
          slotRules: cleanSlotRules(args.monsterIds, args.slotRules),
          notes: args.notes,
          createdAt: new Date().toISOString(),
          createdByPlayerId: args.createdByPlayerId,
          sourcePrintPath: null,
          targetIds: args.kind === "counter" ? args.targetDefenseIds : [],
        };
        db.formations.push(formation);
        return { id: formation.id, duplicate: false, hasSource: false };
      },
    );
    if (args.sourcePrint && !result.hasSource) {
      const settings = loadSettings();
      const path = `data/prints/source-f${result.id}.jpg`;
      const existingFile = await getRemoteFile(settings, path).catch(() => null);
      await putRemoteFile(
        settings, path, args.sourcePrint.dataBase64,
        `Print de origem da formação ${result.id}`, existingFile?.sha,
      );
      await mutateDb(`Ligar print de origem à formação ${result.id}`, (db) => {
        const formation = db.formations.find((f) => f.id === result.id);
        if (formation) formation.sourcePrintPath = path;
      });
    }
    return { id: result.id, duplicate: result.duplicate };
  },

  async updateFormation(args: {
    id: number; monsterIds: number[]; slotRules: SlotRules; notes: string;
  }): Promise<{ ok: boolean }> {
    const monsters = await loadCatalog();
    validateMonsterIds(monsters, args.monsterIds);
    await mutateDb(`Editar formação ${args.id}`, (db) => {
      const formation = db.formations.find((f) => f.id === args.id);
      if (!formation) throw new Error("Formação não encontrada.");
      const key = canonicalKey(args);
      const clash = db.formations.find(
        (f) => f.id !== args.id && f.kind === formation.kind && canonicalKey(f) === key,
      );
      if (clash) throw new Error("Já existe uma formação igual (trocar 2º/3º não cria outra).");
      formation.monsterIds = args.monsterIds;
      formation.slotRules = cleanSlotRules(args.monsterIds, args.slotRules);
      formation.notes = args.notes;
    });
    return { ok: true };
  },

  async deleteFormation(args: { id: number }): Promise<{ ok: boolean }> {
    const settings = loadSettings();
    const { db } = await readDb(settings);
    const paths = db.prints.filter((p) => p.formationId === args.id).map((p) => p.path);
    const source = db.formations.find((f) => f.id === args.id)?.sourcePrintPath;
    if (source) paths.push(source);
    await mutateDb(`Excluir formação ${args.id}`, (draft) => {
      draft.formations = draft.formations.filter((f) => f.id !== args.id);
      draft.prints = draft.prints.filter((p) => p.formationId !== args.id);
      draft.runeNotes = draft.runeNotes.filter((n) => n.formationId !== args.id);
      draft.artifactNotes = draft.artifactNotes.filter((n) => n.formationId !== args.id);
      for (const counter of draft.formations) {
        counter.targetIds = counter.targetIds.filter((id) => id !== args.id);
      }
      // Conjuntos específicos contra a defesa excluída somem com ela.
      draft.prints = draft.prints.filter((p) => p.contextDefenseId !== args.id);
      draft.runeNotes = draft.runeNotes.filter((n) => n.contextDefenseId !== args.id);
      draft.artifactNotes = draft.artifactNotes.filter((n) => n.contextDefenseId !== args.id);
    });
    for (const path of paths) {
      await deleteRemoteFile(settings, path, `Apagar print da formação ${args.id}`).catch(() => undefined);
      imageUrlCache.delete(path);
    }
    return { ok: true };
  },

  async setCounterTargets(args: {
    counterId: number; targetDefenseIds: number[];
  }): Promise<{ ok: boolean }> {
    await mutateDb(`Atualizar defesas alvo do counter ${args.counterId}`, (db) => {
      const counter = db.formations.find((f) => f.id === args.counterId && f.kind === "counter");
      if (!counter) throw new Error("Counter não encontrado.");
      counter.targetIds = args.targetDefenseIds.filter((id) =>
        db.formations.some((f) => f.id === id && f.kind === "defense"),
      );
      if (counter.targetIds.length === 0) {
        throw new Error("Ligue o counter a pelo menos uma defesa alvo.");
      }
    });
    return { ok: true };
  },

  async uploadPrint(args: {
    formationId: number;
    playerId: number;
    contextDefenseId: number | null;
    position: number;
    slot: string;
    image: { dataBase64: string; mimeType: string };
  }): Promise<{ ok: boolean }> {
    const settings = loadSettings();
    const context = args.contextDefenseId ?? 0;
    const path =
      `data/prints/f${args.formationId}-p${args.playerId}-c${context}` +
      `-pos${args.position}-${args.slot}.jpg`;
    const existingFile = await getRemoteFile(settings, path).catch(() => null);
    await putRemoteFile(
      settings, path, args.image.dataBase64,
      `Print de runa/artefato (formação ${args.formationId}, posição ${args.position + 1}, ${args.slot})`,
      existingFile?.sha,
    );
    imageUrlCache.delete(path);
    await mutateDb(`Registrar print da formação ${args.formationId}`, (db) => {
      const existing = db.prints.find(
        (p) =>
          p.formationId === args.formationId &&
          p.playerId === args.playerId &&
          p.contextDefenseId === args.contextDefenseId &&
          p.position === args.position &&
          p.slot === args.slot,
      );
      if (existing) {
        existing.path = path;
      } else {
        db.prints.push({
          id: db.nextPrintId++,
          formationId: args.formationId,
          playerId: args.playerId,
          contextDefenseId: args.contextDefenseId,
          position: args.position,
          slot: args.slot,
          path,
        });
      }
    });
    return { ok: true };
  },

  async deletePrint(args: {
    formationId: number;
    playerId: number;
    contextDefenseId: number | null;
    position: number;
    slot: string;
  }): Promise<{ ok: boolean }> {
    const settings = loadSettings();
    const { db } = await readDb(settings);
    const target = db.prints.find(
      (p) =>
        p.formationId === args.formationId &&
        p.playerId === args.playerId &&
        p.contextDefenseId === args.contextDefenseId &&
        p.position === args.position &&
        p.slot === args.slot,
    );
    await mutateDb(`Remover print da formação ${args.formationId}`, (draft) => {
      draft.prints = draft.prints.filter((p) => p.id !== target?.id);
    });
    if (target) {
      await deleteRemoteFile(settings, target.path, "Apagar print de runa/artefato").catch(() => undefined);
      imageUrlCache.delete(target.path);
    }
    return { ok: true };
  },

  async setRuneNotes(args: {
    formationId: number;
    playerId: number;
    contextDefenseId: number | null;
    notes: string;
  }): Promise<{ ok: boolean }> {
    await mutateDb(`Anotação de runas da formação ${args.formationId}`, (db) => {
      const existing = db.runeNotes.find(
        (n) =>
          n.formationId === args.formationId &&
          n.playerId === args.playerId &&
          n.contextDefenseId === args.contextDefenseId,
      );
      if (existing) existing.notes = args.notes;
      else db.runeNotes.push({ ...args });
    });
    return { ok: true };
  },

  /** Grava o foco dos artefatos de um monstro; os dois campos vazios apagam. */
  async setArtifactNote(args: ArtifactNote): Promise<{ ok: boolean }> {
    const note = { ...args, element: args.element.trim(), type: args.type.trim() };
    await mutateDb(`Artefatos da formação ${args.formationId}, posição ${args.position + 1}`, (db) => {
      if (!db.formations.some((f) => f.id === args.formationId)) throw new Error("Formação não encontrada.");
      db.artifactNotes = db.artifactNotes.filter(
        (n) =>
          n.formationId !== args.formationId ||
          n.playerId !== args.playerId ||
          n.contextDefenseId !== args.contextDefenseId ||
          n.position !== args.position,
      );
      if (note.element || note.type) db.artifactNotes.push(note);
    });
    return { ok: true };
  },

  /** Grava o voto do jogador no Guia de Dupes; `vote: null` apaga. */
  async setDupeVote(args: {
    monsterId: number;
    playerId: number;
    vote: { worth: boolean; count: number | null } | null;
  }): Promise<{ ok: boolean }> {
    const { monsterId, playerId, vote } = args;
    const monster = (await loadCatalog()).find((m) => m.id === monsterId);
    if (!monster) throw new Error("Monstro não encontrado no catálogo.");
    const count = vote?.worth ? vote.count : null;
    if (vote?.worth && !(Number.isInteger(count) && count! >= 1 && count! <= MAX_DUPES)) {
      throw new Error(`Informe de 1 a ${MAX_DUPES} dupes.`);
    }
    await mutateDb(`Guia de Dupes: ${monster.name}`, (db) => {
      if (!db.players.some((p) => p.id === playerId)) throw new Error("Jogador não encontrado.");
      db.dupeVotes = db.dupeVotes.filter((v) => v.monsterId !== monsterId || v.playerId !== playerId);
      if (vote) db.dupeVotes.push({ monsterId, playerId, worth: vote.worth, count });
    });
    return { ok: true };
  },

  async createPlayer(args: { name: string }): Promise<{ id: number; claimedPrints: number }> {
    const name = args.name.trim();
    if (!name) throw new Error("Dê um nome ao jogador.");
    return mutateDb(`Criar jogador ${name}`, (db) => {
      if (db.players.some((p) => playerNameKey(p.name) === playerNameKey(name))) {
        throw new Error(`Já existe um jogador chamado “${name}”. Selecione ele na lista.`);
      }
      const player: DbPlayer = {
        id: db.nextPlayerId++,
        name,
        createdAt: new Date().toISOString(),
      };
      db.players.push(player);
      let claimedPrints = 0;
      if (db.players.length === 1) {
        for (const print of db.prints) {
          if (print.playerId === null) {
            print.playerId = player.id;
            claimedPrints++;
          }
        }
      }
      return { id: player.id, claimedPrints };
    });
  },

  async renamePlayer(args: { id: number; name: string }): Promise<{ ok: boolean }> {
    const name = args.name.trim();
    if (!name) throw new Error("Dê um nome ao jogador.");
    await mutateDb(`Renomear jogador ${args.id}`, (db) => {
      if (db.players.some((p) => p.id !== args.id && playerNameKey(p.name) === playerNameKey(name))) {
        throw new Error(`Já existe um jogador chamado “${name}”.`);
      }
      const player = db.players.find((p) => p.id === args.id);
      if (!player) throw new Error("Jogador não encontrado.");
      player.name = name;
    });
    return { ok: true };
  },

  async deletePlayer(args: { id: number }): Promise<{ ok: boolean }> {
    const settings = loadSettings();
    const { db } = await readDb(settings);
    const paths = db.prints.filter((p) => p.playerId === args.id).map((p) => p.path);
    await mutateDb(`Excluir jogador ${args.id}`, (draft) => {
      draft.players = draft.players.filter((p) => p.id !== args.id);
      draft.prints = draft.prints.filter((p) => p.playerId !== args.id);
      draft.runeNotes = draft.runeNotes.filter((n) => n.playerId !== args.id);
      draft.artifactNotes = draft.artifactNotes.filter((n) => n.playerId !== args.id);
      draft.dupeVotes = draft.dupeVotes.filter((v) => v.playerId !== args.id);
    });
    for (const path of paths) {
      await deleteRemoteFile(settings, path, "Apagar print do jogador excluído").catch(() => undefined);
      imageUrlCache.delete(path);
    }
    return { ok: true };
  },

  async claimLegacyPrints(args: { playerId: number }): Promise<{ claimedPrints: number }> {
    return mutateDb("Atribuir prints antigos ao jogador", (db) => {
      let claimedPrints = 0;
      for (const print of db.prints) {
        if (print.playerId === null) {
          print.playerId = args.playerId;
          claimedPrints++;
        }
      }
      return { claimedPrints };
    });
  },

  /** Testa token/repo sem gravar nada. */
  async testConnection(settings: Settings): Promise<string> {
    const res = await fetch(
      `https://api.github.com/repos/${settings.owner}/${settings.repo}`,
      { headers: ghHeaders(settings) },
    );
    if (!res.ok) throw ghError(res.status, "Testando conexão");
    const json = (await res.json()) as { full_name: string; private: boolean };
    return `Conectado a ${json.full_name} (${json.private ? "privado" : "público"}).`;
  },
};

export type Api = typeof api;
