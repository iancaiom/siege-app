import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Camera,
  Check,
  ChevronDown,
  Copy,
  Crown,
  Eye,
  ImagePlus,
  Info,
  Layers,
  Loader2,
  Minus,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Star,
  Swords,
  Target,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
  Settings as SettingsIcon,
} from "lucide-react";
import {
  ANY_MONSTER,
  api,
  isSecondAwakened,
  MAX_DUPES,
  vsIconBoxes,
  type ApiResponse,
  type IconBox,
  type Settings,
  type SlotRule,
  type SlotRules,
} from "./api";
import { SettingsSheet } from "./SettingsSheet";

type State = ApiResponse<typeof api, "getState">;
type Monster = State["monsters"][number];
type Formation = State["formations"][number];
type Player = State["players"][number];
type RunePrint = Formation["prints"][number];
type Kind = "defense" | "counter";
type Tab = Kind | "dupes";
type DupeVote = State["dupeVotes"][number];

const ACTIVE_PLAYER_KEY = "siege-active-player-id";
const PLAYER_COLORS = [
  "#e8b33d", "#38bdf8", "#f87171", "#4ade80",
  "#a78bfa", "#fb923c", "#2dd4bf", "#f472b6",
];

function playerColor(playerId: number): string {
  return PLAYER_COLORS[Math.abs(playerId) % PLAYER_COLORS.length] ?? PLAYER_COLORS[0] ?? "#e8b33d";
}

function PlayerAvatar({ player, sizeClass = "h-7 w-7 text-xs" }: { player: Player; sizeClass?: string }) {
  return (
    <span
      aria-hidden
      className={`${sizeClass} flex shrink-0 items-center justify-center rounded-full font-display font-bold text-[#101828]`}
      style={{ background: playerColor(player.id) }}
    >
      {player.name.trim().slice(0, 1).toUpperCase() || "?"}
    </span>
  );
}

/**
 * Prints que valem para um jogador num contexto: o conjunto geral é a base e,
 * contra uma defesa alvo específica, o print específico substitui o geral no
 * mesmo slot (os mesmos monstros podem usar runas diferentes por defesa).
 */
function effectivePrints(
  formation: Formation,
  playerId: number,
  contextDefenseId: number | null,
): Map<string, { print: RunePrint; specific: boolean }> {
  const map = new Map<string, { print: RunePrint; specific: boolean }>();
  for (const print of formation.prints) {
    if (print.playerId !== playerId) continue;
    if (print.contextDefenseId === null) {
      map.set(`${print.position}-${print.slot}`, { print, specific: false });
    }
  }
  if (contextDefenseId !== null) {
    for (const print of formation.prints) {
      if (print.playerId !== playerId) continue;
      if (print.contextDefenseId === contextDefenseId) {
        map.set(`${print.position}-${print.slot}`, { print, specific: true });
      }
    }
  }
  return map;
}

function exactArtifacts(
  formation: Formation,
  playerId: number,
  position: number,
  contextDefenseId: number | null,
): { element: string; type: string } {
  const note = formation.artifactNotes.find(
    (n) => n.playerId === playerId && n.position === position && n.contextDefenseId === contextDefenseId,
  );
  return { element: note?.element ?? "", type: note?.type ?? "" };
}

/** O jogador já pôs print de runas ou foco de artefatos neste monstro? */
function hasSet(
  formation: Formation,
  playerId: number,
  position: number,
  contextDefenseId: number | null,
): boolean {
  for (const key of effectivePrints(formation, playerId, contextDefenseId).keys()) {
    if (key.startsWith(`${position}-`)) return true;
  }
  return [null, contextDefenseId].some((context) => {
    const note = exactArtifacts(formation, playerId, position, context);
    return Boolean(note.element || note.type);
  });
}

function exactRuneNote(
  formation: Formation,
  playerId: number,
  contextDefenseId: number | null,
): string {
  return (
    formation.runeNotes.find(
      (n) => n.playerId === playerId && n.contextDefenseId === contextDefenseId,
    )?.notes ?? ""
  );
}

function effectiveRuneNote(
  formation: Formation,
  playerId: number,
  contextDefenseId: number | null,
): string {
  const specific = exactRuneNote(formation, playerId, contextDefenseId);
  if (specific || contextDefenseId === null) return specific;
  return exactRuneNote(formation, playerId, null);
}

const ELEMENTS = [
  { key: "Water", label: "Água", color: "#38bdf8" },
  { key: "Fire", label: "Fogo", color: "#f87171" },
  { key: "Wind", label: "Vento", color: "#eab308" },
  { key: "Light", label: "Luz", color: "#d9c26a" },
  { key: "Dark", label: "Trevas", color: "#a78bfa" },
] as const;

const ARCHETYPE_PT: Record<string, string> = {
  Attack: "Ataque",
  Defense: "Defesa",
  HP: "HP",
  Support: "Suporte",
  Material: "Material",
};

/** Print único com as 6 runas do monstro. */
const RUNES_SLOT = "runes";

/** Formato antigo (um print por runa e artefato): só dá para ver e remover. */
const LEGACY_PRINT_SLOTS = [
  { slot: "rune1", label: "Runa 1" },
  { slot: "rune2", label: "Runa 2" },
  { slot: "rune3", label: "Runa 3" },
  { slot: "rune4", label: "Runa 4" },
  { slot: "rune5", label: "Runa 5" },
  { slot: "rune6", label: "Runa 6" },
  { slot: "artifact1", label: "Artefato 1" },
  { slot: "artifact2", label: "Artefato 2" },
] as const;

function elementInfo(element: string) {
  if (element === ANY_MONSTER.element) return { key: element, label: "monstro", color: "#94a3b8" };
  return ELEMENTS.find((e) => e.key === element) ?? ELEMENTS[0];
}

/** "Riley · Qualquer (exceto Actaeon) · Lamiella" */
function monsterNames(
  f: Pick<Formation, "monsterIds" | "slotRules">,
  monstersById: Map<number, Monster>,
  separator = " · ",
): string {
  const name = (id: number) => monstersById.get(id)?.name ?? "?";
  return f.monsterIds
    .map((id, i) => {
      const except = f.slotRules[i]?.exceptIds ?? [];
      if (except.length === 0) return name(id);
      const more = except.length > 2 ? ` +${except.length - 2}` : "";
      return `${name(id)} (exceto ${except.slice(0, 2).map(name).join(", ")}${more})`;
    })
    .join(separator);
}

function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

interface CompressedImage {
  dataBase64: string;
  mimeType: string;
  previewUrl: string;
}

async function compressImage(file: File, maxDim: number, quality = 0.84): Promise<CompressedImage> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx2d = canvas.getContext("2d");
  if (!ctx2d) throw new Error("Não consegui processar a imagem.");
  ctx2d.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const dataUrl = canvas.toDataURL("image/jpeg", quality);
  return {
    dataBase64: dataUrl.split(",")[1] ?? "",
    mimeType: "image/jpeg",
    previewUrl: dataUrl,
  };
}

/**
 * Recorta os 3 ícones do lado certo do VS no print de referência e amplia
 * cada um, para o player conferir visualmente enquanto seleciona os
 * monstros manualmente no catálogo. Nenhuma identificação automática.
 */
async function cropIcons(
  file: File,
  boxes: (IconBox | null)[],
): Promise<CompressedImage[] | null> {
  if (boxes.length !== 3 || boxes.some((b) => !b)) return null;
  const bitmap = await createImageBitmap(file);
  try {
    const crops: CompressedImage[] = [];
    for (const box of boxes) {
      if (!box) return null;
      if (box.w < 0.02 || box.w > 0.5 || box.h < 0.02 || box.h > 0.6) return null;
      const marginX = box.w * 0.12;
      const marginY = box.h * 0.12;
      const sx = Math.max(0, (box.x - marginX) * bitmap.width);
      const sy = Math.max(0, (box.y - marginY) * bitmap.height);
      const sw = Math.min(bitmap.width - sx, (box.w + marginX * 2) * bitmap.width);
      const sh = Math.min(bitmap.height - sy, (box.h + marginY * 2) * bitmap.height);
      if (sw < 24 || sh < 24) return null;
      const canvas = document.createElement("canvas");
      canvas.width = 256;
      canvas.height = 256;
      const ctx2d = canvas.getContext("2d");
      if (!ctx2d) return null;
      ctx2d.drawImage(bitmap, sx, sy, sw, sh, 0, 0, 256, 256);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
      crops.push({
        dataBase64: dataUrl.split(",")[1] ?? "",
        mimeType: "image/jpeg",
        previewUrl: dataUrl,
      });
    }
    return crops;
  } finally {
    bitmap.close();
  }
}

function MonsterIcon({
  monster,
  sizeClass = "h-16 w-16",
}: {
  monster: Monster;
  sizeClass?: string;
}) {
  const el = elementInfo(monster.element);
  if (monster.iconUrl) {
    return (
      <img
        src={monster.iconUrl}
        alt={monster.name}
        loading="lazy"
        className={`${sizeClass} rounded-xl object-cover`}
        style={{ boxShadow: `0 0 0 2px ${el.color}` }}
      />
    );
  }
  return (
    <div
      aria-label={monster.name}
      className={`${sizeClass} flex items-center justify-center rounded-xl font-display text-lg font-bold`}
      style={{ background: `${el.color}33`, boxShadow: `inset 0 0 0 2px ${el.color}`, color: el.color }}
    >
      {monster.id === ANY_MONSTER.id ? "?" : monster.name.slice(0, 2).toUpperCase()}
    </div>
  );
}

function Stars({ count }: { count: number }) {
  if (!count) return null;
  return (
    <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[var(--accent)]">
      <Star size={11} fill="currentColor" aria-hidden />
      {count}
    </span>
  );
}

type Sheet =
  | { type: "form"; kind: Kind; editing?: Formation; presetTargets?: number[] }
  | { type: "prints"; formationId: number; position: number; initialContext: number | null }
  | { type: "targets"; counterId: number }
  | { type: "players" }
  | { type: "dupes"; monsterId: number }
  | null;

type FinderSlots = (number | null)[];
const EMPTY_FINDER: FinderSlots = [null, null, null];
const SLOT_ORDERS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]] as const;

/**
 * Compara os monstros procurados com uma defesa. null = não bate; quanto menor,
 * melhor. Slots "qualquer monstro" aceitam todos menos as exceções e somam 1;
 * líder em outra posição soma OTHER_LEADER.
 */
const OTHER_LEADER = 10;
function defenseMatchScore(wanted: FinderSlots, defense: Formation): number | null {
  let best: number | null = null;
  for (const order of SLOT_ORDERS) {
    let score = order[0] === 0 ? 0 : OTHER_LEADER;
    const fits = wanted.every((id, i) => {
      if (id === null) return true;
      const slot = order[i] as number;
      if (defense.monsterIds[slot] === id) return true;
      score += 1;
      // Com outro líder, só monstros exatos: "qualquer" traria defesas sem relação.
      if (order[0] !== 0) return false;
      return defense.monsterIds[slot] === ANY_MONSTER.id && !defense.slotRules[slot]?.exceptIds.includes(id);
    });
    if (fits && (best === null || score < best)) best = score;
  }
  return best;
}

export function App() {
  const queryClient = useQueryClient();
  const state = useQuery({ queryKey: ["state"], queryFn: () => api.getState({}) });
  const [tab, setTab] = useState<Tab>("defense");
  const mainRef = useRef<HTMLElement>(null);
  const [search, setSearch] = useState("");
  const [targetFilter, setTargetFilter] = useState<number | null>(null);
  const [finder, setFinder] = useState<FinderSlots>(EMPTY_FINDER);
  const [finderPosition, setFinderPosition] = useState<number | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [detailMonsterId, setDetailMonsterId] = useState<number | null>(null);
  const [viewer, setViewer] = useState<{ url: string; title: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Formation | null>(null);
  const [notice, setNotice] = useState("");
  const [activePlayerId, setActivePlayerId] = useState<number | null>(() => {
    try {
      const saved = Number(localStorage.getItem(ACTIVE_PLAYER_KEY));
      return Number.isInteger(saved) && saved > 0 ? saved : null;
    } catch {
      return null;
    }
  });
  const [syncStatus, setSyncStatus] = useState<"idle" | "running" | "error">("idle");
  const [showSettings, setShowSettings] = useState(false);
  const [syncMessage, setSyncMessage] = useState("");
  const syncStartedRef = useRef(false);

  const data = state.data;
  const monstersById = useMemo(
    () => new Map([ANY_MONSTER, ...(data?.monsters ?? [])].map((m) => [m.id, m])),
    [data],
  );
  const defenses = useMemo(
    () => (data?.formations ?? []).filter((f) => f.kind === "defense"),
    [data],
  );
  const counters = useMemo(
    () => (data?.formations ?? []).filter((f) => f.kind === "counter"),
    [data],
  );
  const players = data?.players ?? [];
  const playersById = useMemo(
    () => new Map(players.map((player) => [player.id, player])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data],
  );
  const activePlayer =
    activePlayerId !== null ? playersById.get(activePlayerId) ?? null : null;
  const legacyPrintCount = (data?.formations ?? []).reduce(
    (sum, f) => sum + f.prints.filter((pr) => pr.playerId === null).length,
    0,
  );

  const selectPlayer = (playerId: number | null) => {
    setActivePlayerId(playerId);
    try {
      if (playerId === null) localStorage.removeItem(ACTIVE_PLAYER_KEY);
      else localStorage.setItem(ACTIVE_PLAYER_KEY, String(playerId));
    } catch {
      // sem localStorage, a escolha vale só nesta sessão
    }
  };

  useEffect(() => {
    if (data && activePlayerId !== null && !playersById.has(activePlayerId)) {
      selectPlayer(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, activePlayerId]);

  const openPrints = (formation: Formation, position: number, initialContext: number | null = null) => {
    if (!activePlayer) {
      setSheet({ type: "players" });
      return;
    }
    setSheet({
      type: "prints",
      formationId: formation.id,
      position,
      initialContext,
    });
  };

  const runSync = async (forceCatalog: boolean) => {
    if (syncStatus === "running") return;
    setSyncStatus("running");
    setSyncMessage("");
    try {
      const current = await api.getState({});
      if (forceCatalog || current.catalog.total === 0) {
        setSyncMessage("Buscando monstros no swgt.io…");
        await api.syncCatalog({});
        await queryClient.invalidateQueries({ queryKey: ["state"] });
      }
      for (let round = 0; round < 20; round++) {
        const r = await api.syncIcons({ limit: 120 });
        await queryClient.invalidateQueries({ queryKey: ["state"] });
        if (r.remaining === 0) break;
        setSyncMessage(`Baixando miniaturas… faltam ${r.remaining}`);
        if (r.downloaded === 0) {
          throw new Error("Algumas miniaturas não baixaram. Toque em atualizar para tentar de novo.");
        }
      }
      setSyncStatus("idle");
      setSyncMessage("");
    } catch (e) {
      setSyncStatus("error");
      setSyncMessage(e instanceof Error ? e.message : "Falha ao sincronizar com o swgt.io.");
    }
  };

  useEffect(() => {
    if (!data || syncStartedRef.current) return;
    if (data.catalog.total === 0 || data.catalog.iconsReady < data.catalog.total) {
      syncStartedRef.current = true;
      void runSync(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.deleteFormation({ id }),
    onSuccess: () => {
      setConfirmDelete(null);
      setNotice("Formação excluída.");
      void queryClient.invalidateQueries({ queryKey: ["state"] });
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "Não consegui excluir."),
  });

  const formationMatches = (f: Formation, q: string): boolean => {
    if (!q) return true;
    const names = f.monsterIds
      .map((id) => monstersById.get(id))
      .filter(Boolean)
      .map((m) => `${m?.name} ${m?.family}`)
      .join(" ");
    const targetNames = f.targetIds
      .flatMap((tid) => data?.formations.find((x) => x.id === tid)?.monsterIds ?? [])
      .map((id) => monstersById.get(id)?.name ?? "")
      .join(" ");
    const slotNotes = f.slotRules.map((rule) => rule?.note ?? "").join(" ");
    const runeText = f.runeNotes.map((n) => n.notes).join(" ");
    const creator =
      f.createdByPlayerId !== null
        ? playersById.get(f.createdByPlayerId)?.name ?? ""
        : "";
    return normalize(`${names} ${targetNames} ${f.notes} ${slotNotes} ${runeText} ${creator}`).includes(q);
  };

  const q = normalize(search);
  const visibleDefenses = defenses.filter((f) => formationMatches(f, q));
  const visibleCounters = counters.filter(
    (f) =>
      formationMatches(f, q) &&
      (targetFilter === null || f.targetIds.includes(targetFilter)),
  );
  const finding = finder.some((id) => id !== null);
  /** Counters mostrados, com a defesa alvo que vale para as runas do card. */
  const counterResults = visibleCounters
    .map((counter) => {
      if (!finding) {
        const targeted = targetFilter !== null && counter.targetIds.includes(targetFilter);
        return { counter, contextId: targeted ? targetFilter : null, score: 0 };
      }
      let best: { counter: Formation; contextId: number | null; score: number } | null = null;
      for (const defense of defenses) {
        if (!counter.targetIds.includes(defense.id)) continue;
        const score = defenseMatchScore(finder, defense);
        if (score !== null && (best === null || score < best.score)) best = { counter, contextId: defense.id, score };
      }
      return best;
    })
    .filter((result) => result !== null)
    .sort((a, b) => a.score - b.score);
  const sameLeader = counterResults.filter((result) => result.score < OTHER_LEADER);
  const otherLeader = counterResults.filter((result) => result.score >= OTHER_LEADER);
  // O filtro por uma defesa cadastrada e as 3 caixas não valem ao mesmo tempo.
  const filterByDefense = (defenseId: number) => {
    setTargetFilter(defenseId);
    setFinder(EMPTY_FINDER);
  };
  const filterDefense = targetFilter
    ? defenses.find((f) => f.id === targetFilter)
    : undefined;

  const formationTitle = (f: Formation) =>
    monsterNames(f, monstersById);

  // Durante a busca, os avisos saem para os resultados subirem ao topo.
  const searching = tab !== "dupes" && search.trim() !== "";

  return (
    <div className="flex h-dvh-safe flex-col bg-[var(--bg)] text-[var(--text)]">
      <header className="z-30 shrink-0 border-b border-[var(--border)] bg-[var(--bg)]/95 pt-safe backdrop-blur">
        <div className="mx-auto max-w-5xl px-4 pb-3">
          <div className="flex items-center justify-between gap-2 pt-3">
            <p className="font-display text-sm font-semibold tracking-widest text-[var(--dim)]">
              SIEGE · FORMAÇÕES
            </p>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label={
                  activePlayer
                    ? `Jogador atual: ${activePlayer.name}. Trocar de jogador`
                    : "Selecionar ou criar jogador"
                }
                onClick={() => setSheet({ type: "players" })}
                className="flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] py-1 pl-1 pr-2 text-xs font-bold"
              >
                {activePlayer ? (
                  <>
                    <PlayerAvatar player={activePlayer} sizeClass="h-6 w-6 text-[11px]" />
                    <span className="max-w-24 truncate">{activePlayer.name}</span>
                  </>
                ) : (
                  <>
                    <Users size={16} className="ml-1 text-[var(--accent)]" aria-hidden />
                    <span>Jogador</span>
                  </>
                )}
                <ChevronDown size={14} className="text-[var(--dim)]" aria-hidden />
              </button>
              <button
                type="button"
                aria-label="Configurações do GitHub"
                onClick={() => setShowSettings(true)}
                className="flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-semibold text-[var(--dim)] sm:px-3"
              >
                <SettingsIcon size={14} aria-hidden />
                <span className="hidden sm:inline">GitHub</span>
              </button>
              <button
                type="button"
                aria-label="Atualizar monstros do swgt.io"
                onClick={() => void runSync(true)}
                disabled={syncStatus === "running"}
                className="flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-semibold text-[var(--dim)] disabled:opacity-50 sm:px-3"
              >
                {syncStatus === "running" ? (
                  <Loader2 size={14} className="animate-spin" aria-hidden />
                ) : (
                  <RefreshCw size={14} aria-hidden />
                )}
                <span className="hidden sm:inline">Monstros</span>
              </button>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Seções"
            className="mt-2 grid grid-cols-3 gap-1 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === "defense"}
              onClick={() => setTab("defense")}
              className={`flex min-w-0 items-center justify-center gap-1.5 rounded-xl px-1.5 py-2.5 font-display text-sm font-bold leading-tight tracking-wide sm:gap-2 sm:px-2 sm:text-base ${
                tab === "defense"
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "text-[var(--dim)]"
              }`}
            >
              <Shield size={18} aria-hidden className="hidden shrink-0 sm:block" />
              DEFESAS RECOMENDADAS
              <span className="shrink-0 rounded-full bg-black/20 px-1.5 text-xs">{defenses.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "counter"}
              onClick={() => setTab("counter")}
              className={`flex min-w-0 items-center justify-center gap-1.5 rounded-xl px-1.5 py-2.5 font-display text-sm font-bold leading-tight tracking-wide sm:gap-2 sm:px-2 sm:text-base ${
                tab === "counter"
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "text-[var(--dim)]"
              }`}
            >
              <Swords size={18} aria-hidden className="hidden shrink-0 sm:block" />
              COUNTERS
              <span className="shrink-0 rounded-full bg-black/20 px-1.5 text-xs">{counters.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "dupes"}
              onClick={() => setTab("dupes")}
              className={`flex min-w-0 items-center justify-center gap-1.5 rounded-xl px-1.5 py-2.5 font-display text-sm font-bold leading-tight tracking-wide sm:gap-2 sm:px-2 sm:text-base ${
                tab === "dupes"
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "text-[var(--dim)]"
              }`}
            >
              <Copy size={18} aria-hidden className="hidden shrink-0 sm:block" />
              GUIA DE DUPES
            </button>
          </div>

          <div className={`relative mt-3 ${tab === "dupes" ? "hidden" : ""}`}>
            <Search
              size={18}
              aria-hidden
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]"
            />
            <input
              aria-label="Buscar por monstro"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                mainRef.current?.scrollTo({ top: 0 });
              }}
              enterKeyHint="search"
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              placeholder="Buscar por monstro…"
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] py-2.5 pl-10 pr-3 text-base outline-none placeholder:text-[var(--dim)] focus:border-[var(--accent)]"
            />
          </div>
        </div>
      </header>

      <main ref={mainRef} className="mx-auto min-h-0 w-full max-w-5xl flex-1 overflow-y-auto px-4 pb-6 pt-4">
        {(syncStatus === "running" || syncStatus === "error") && (
          <div
            role="status"
            className="mb-4 flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm"
          >
            {syncStatus === "running" ? (
              <Loader2 size={16} className="shrink-0 animate-spin text-[var(--accent)]" aria-hidden />
            ) : (
              <RefreshCw size={16} className="shrink-0 text-[var(--danger)]" aria-hidden />
            )}
            <span className="flex-1">
              {syncMessage ||
                (data
                  ? `Sincronizando monstros do swgt.io… ${data.catalog.iconsReady} de ${data.catalog.total} miniaturas`
                  : "Sincronizando monstros do swgt.io…")}
            </span>
            {syncStatus === "error" && (
              <button
                type="button"
                onClick={() => void runSync(true)}
                className="shrink-0 rounded-lg bg-[var(--accent)] px-3 py-1.5 font-display font-bold text-[var(--on-accent)]"
              >
                Tentar de novo
              </button>
            )}
          </div>
        )}

        {notice && !searching && (
          <div
            role="status"
            className="mb-4 flex items-center gap-2 rounded-xl border border-[var(--accent)] bg-[var(--surface)] px-3 py-2.5 text-sm font-medium"
          >
            <Check size={16} className="shrink-0 text-[var(--accent)]" aria-hidden />
            <span className="flex-1">{notice}</span>
            <button
              type="button"
              aria-label="Fechar aviso"
              onClick={() => setNotice("")}
              className="shrink-0 rounded-lg px-2 text-[var(--dim)]"
            >
              <X size={16} aria-hidden />
            </button>
          </div>
        )}

        {data && data.storage.readOnly && !searching && (
          <div role="status" className="mb-4 flex items-center gap-2 rounded-xl border border-[var(--accent)]/60 bg-[var(--surface)] px-3 py-2.5 text-sm">
            <span className="flex-1">
              {data.storage.message ||
                "Modo somente leitura: cole seu token do GitHub para salvar jogadores, formações e prints no repositório."}
            </span>
            <button type="button" onClick={() => setShowSettings(true)} className="shrink-0 rounded-lg bg-[var(--accent)] px-3 py-1.5 font-display font-bold text-[var(--on-accent)]">
              Configurar
            </button>
          </div>
        )}

        {data && !activePlayer && !searching && (
          <section className="mb-4 rounded-3xl border border-[var(--accent)]/60 bg-[var(--surface)] p-4">
            <h2 className="flex items-center gap-2 font-display text-lg font-bold">
              <Users size={20} className="text-[var(--accent)]" aria-hidden />
              {players.length === 0 ? "Crie seu jogador" : "Quem está jogando?"}
            </h2>
            <p className="mt-1 text-sm text-[var(--dim)]">
              As formações são compartilhadas, mas o conjunto de runas é de cada
              jogador — e um counter pode usar runas diferentes contra defesas
              diferentes.
              {players.length === 0 && legacyPrintCount > 0
                ? ` Os ${legacyPrintCount} prints antigos passam para o primeiro jogador criado.`
                : ""}
            </p>
            {players.length > 0 ? (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {players.map((player) => (
                  <button
                    key={player.id}
                    type="button"
                    aria-label={`Jogar como ${player.name}`}
                    onClick={() => selectPlayer(player.id)}
                    className="flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface2)] py-1 pl-1 pr-3 text-sm font-bold"
                  >
                    <PlayerAvatar player={player} sizeClass="h-6 w-6 text-[11px]" />
                    {player.name}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setSheet({ type: "players" })}
                  className="flex items-center gap-1 rounded-full bg-[var(--accent)] px-3 py-1.5 text-sm font-bold text-[var(--on-accent)]"
                >
                  <UserPlus size={15} aria-hidden /> Novo jogador
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setSheet({ type: "players" })}
                className="mt-3 flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2.5 font-display font-bold text-[var(--on-accent)]"
              >
                <UserPlus size={17} aria-hidden /> Criar jogador
              </button>
            )}
          </section>
        )}

        {data && activePlayer && !searching && (
          <div className="mb-4 flex items-center gap-2 text-sm text-[var(--dim)]">
            <PlayerAvatar player={activePlayer} sizeClass="h-6 w-6 text-[11px]" />
            <span className="min-w-0 flex-1">
              {tab === "dupes" ? "Opinando como" : "Conjuntos de runas de"}{" "}
              <strong className="text-[var(--text)]">{activePlayer.name}</strong>
              {tab === "counter" && filterDefense
                ? " contra a defesa filtrada (específico substitui o geral)"
                : ""}
            </span>
            <button
              type="button"
              onClick={() => setSheet({ type: "players" })}
              className="shrink-0 rounded-lg px-2 py-1 text-xs font-bold text-[var(--accent-strong)]"
            >
              Trocar
            </button>
          </div>
        )}

        {state.isPending && (
          <p className="py-16 text-center text-[var(--dim)]">Carregando formações…</p>
        )}
        {state.error && (
          <div className="py-16 text-center">
            <p className="text-[var(--danger)]">Não consegui carregar suas formações.</p>
            <p className="mt-1 text-sm text-[var(--dim)]">
              {state.error instanceof Error ? state.error.message : ""}
            </p>
            <button
              type="button"
              onClick={() => void state.refetch()}
              className="mt-3 rounded-xl bg-[var(--accent)] px-4 py-2 font-display font-bold text-[var(--on-accent)]"
            >
              Tentar de novo
            </button>
          </div>
        )}

        {data && tab === "defense" && (
          <>
            {visibleDefenses.length === 0 ? (
              <EmptyState
                title={defenses.length === 0 ? "Nenhuma defesa cadastrada ainda" : "Nada encontrado"}
                body={
                  defenses.length === 0
                    ? "Cadastre sua primeira defesa recomendada selecionando manualmente os 3 monstros."
                    : "Nenhuma defesa com esse monstro. Limpe a busca para ver todas."
                }
              />
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                {visibleDefenses.map((f) => (
                  <FormationCard
                    key={f.id}
                    formation={f}
                    monstersById={monstersById}
                    formations={data.formations}
                    activePlayer={activePlayer}
                    playersById={playersById}
                    contextDefenseId={null}
                    onMonster={setDetailMonsterId}
                    onPrints={(position) => openPrints(f, position)}
                    onEdit={() => setSheet({ type: "form", kind: "defense", editing: f })}
                    onDelete={() => setConfirmDelete(f)}
                    onViewPrint={(url) => setViewer({ url, title: formationTitle(f) })}
                    onShowCounters={() => {
                      filterByDefense(f.id);
                      setTab("counter");
                    }}
                    onAddCounter={() =>
                      setSheet({ type: "form", kind: "counter", presetTargets: [f.id] })
                    }
                  />
                ))}
              </div>
            )}
          </>
        )}

        {data && tab === "counter" && (
          <>
            {(finding || !searching) && (
              <DefenseFinder
                slots={finder}
                monstersById={monstersById}
                onPick={setFinderPosition}
                onClear={(position) => setFinder(finder.map((id, i) => (i === position ? null : id)))}
                onClearAll={() => setFinder(EMPTY_FINDER)}
              />
            )}
            {filterDefense && (
              <div className="mb-4 flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm">
                <Target size={16} className="shrink-0 text-[var(--accent)]" aria-hidden />
                <span className="flex-1">
                  Counters contra: <strong>{formationTitle(filterDefense)}</strong>
                </span>
                <button
                  type="button"
                  aria-label="Limpar filtro de defesa alvo"
                  onClick={() => setTargetFilter(null)}
                  className="shrink-0 rounded-lg px-2 text-[var(--dim)]"
                >
                  <X size={16} aria-hidden />
                </button>
              </div>
            )}
            {finding && (
              <p role="status" className="mb-3 text-center text-sm font-semibold text-[var(--dim)]">
                {counterResults.length === 1
                  ? "1 counter encontrado"
                  : `${counterResults.length} counters encontrados`}
              </p>
            )}
            {counterResults.length === 0 ? (
              <EmptyState
                title={counters.length === 0 ? "Nenhum counter cadastrado ainda" : "Nada encontrado"}
                body={
                  counters.length === 0
                    ? "Cadastre um counter e ligue ele a uma ou mais defesas alvo. O mesmo counter pode servir contra várias defesas."
                    : finding
                      ? "Ninguém cadastrou um counter contra essa defesa ainda. Tente com menos monstros."
                      : "Nenhum counter bate com a busca ou o filtro atual."
                }
              />
            ) : (
              [sameLeader, otherLeader].map((group, i) =>
                group.length === 0 ? null : (
                  <section key={i} className={i === 1 && sameLeader.length > 0 ? "mt-6" : ""}>
                    {i === 1 && (
                      <h2 className="mb-3 font-display text-base font-bold">
                        Mesmos monstros, com outro líder
                      </h2>
                    )}
                    <div className="grid gap-4 sm:grid-cols-2">
                      {group.map(({ counter: f, contextId }) => (
                        <FormationCard
                          key={f.id}
                          formation={f}
                          monstersById={monstersById}
                          formations={data.formations}
                          activePlayer={activePlayer}
                          playersById={playersById}
                          contextDefenseId={contextId}
                          onMonster={setDetailMonsterId}
                          onPrints={(position) => openPrints(f, position, contextId)}
                          onEdit={() => setSheet({ type: "form", kind: "counter", editing: f })}
                          onDelete={() => setConfirmDelete(f)}
                          onViewPrint={(url) => setViewer({ url, title: formationTitle(f) })}
                          onManageTargets={() => setSheet({ type: "targets", counterId: f.id })}
                          onFilterTarget={filterByDefense}
                        />
                      ))}
                    </div>
                  </section>
                ),
              )
            )}
          </>
        )}

        {data && tab === "dupes" && (
          <MonsterBrowser
            monsters={data.monsters}
            verb="Ver dupes de"
            inPage
            onPick={(monster) => setSheet({ type: "dupes", monsterId: monster.id })}
            onMonsterDetail={setDetailMonsterId}
            badge={(monster) => <DupeSummary votes={data.dupeVotes.filter((v) => v.monsterId === monster.id)} />}
          >
            <p className="mt-3 text-sm text-[var(--dim)]">
              Toque em um monstro para ver os times de ataque com ele e dizer se vale a pena ter dupe.
            </p>
          </MonsterBrowser>
        )}
      </main>

      {tab !== "dupes" && (
        <div className="z-30 shrink-0 pb-safe pt-2">
          <div className="mx-auto max-w-5xl px-4">
            <button
              type="button"
              onClick={() => setSheet({ type: "form", kind: tab })}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] py-3.5 font-display text-lg font-bold tracking-wide text-[var(--on-accent)] shadow-lg"
            >
              <Plus size={20} aria-hidden />
              {tab === "defense" ? "CADASTRAR NOVA DEFESA" : "CADASTRAR NOVO COUNTER"}
            </button>
          </div>
        </div>
      )}

      {sheet?.type === "form" && data && (
        <FormationForm
          kind={sheet.kind}
          editing={sheet.editing}
          presetTargets={sheet.presetTargets ?? []}
          monsters={data.monsters}
          defenses={defenses}
          monstersById={monstersById}
          activePlayer={activePlayer}
          onClose={() => setSheet(null)}
          onMonsterDetail={setDetailMonsterId}
          onSaved={(duplicate) => {
            setSheet(null);
            setTab(sheet.kind);
            setNotice(
              duplicate
                ? "Essa formação já estava cadastrada (a ordem do 2º e 3º monstro não diferencia) — mantive o registro existente."
                : sheet.editing
                  ? "Formação atualizada."
                  : sheet.kind === "defense"
                    ? "Defesa cadastrada."
                    : "Counter cadastrado.",
            );
          }}
        />
      )}

      {sheet?.type === "prints" && data && activePlayer && (
        <PrintsSheet
          formation={data.formations.find((f) => f.id === sheet.formationId)}
          formations={data.formations}
          initialPosition={sheet.position}
          initialContext={sheet.initialContext}
          activePlayer={activePlayer}
          monstersById={monstersById}
          onClose={() => setSheet(null)}
          onSwitchPlayer={() => setSheet({ type: "players" })}
          onView={(url, title) => setViewer({ url, title })}
        />
      )}

      {finderPosition !== null && data && (
        <MonsterPicker
          monsters={data.monsters}
          excludedIds={finder.filter((id, i): id is number => id !== null && i !== finderPosition)}
          allowAny={false}
          onPick={(monster) => {
            setFinder(finder.map((id, i) => (i === finderPosition ? monster.id : id)));
            setTargetFilter(null);
            setFinderPosition(null);
          }}
          onClose={() => setFinderPosition(null)}
          onMonsterDetail={setDetailMonsterId}
        />
      )}

      {sheet?.type === "dupes" && data && monstersById.get(sheet.monsterId) && (
        <DupesSheet
          monster={monstersById.get(sheet.monsterId) as Monster}
          formations={data.formations}
          votes={data.dupeVotes.filter((v) => v.monsterId === sheet.monsterId)}
          activePlayer={activePlayer}
          playersById={playersById}
          monstersById={monstersById}
          onMonsterDetail={setDetailMonsterId}
          onChoosePlayer={() => setSheet({ type: "players" })}
          onClose={() => setSheet(null)}
        />
      )}

      {sheet?.type === "players" && data && (
        <PlayersSheet
          players={players}
          activePlayerId={activePlayerId}
          legacyPrintCount={legacyPrintCount}
          onSelect={(playerId) => {
            selectPlayer(playerId);
            setSheet(null);
            const player = playersById.get(playerId);
            if (player) setNotice(`Jogando como ${player.name} — as runas mostradas são as dele.`);
          }}
          onCreated={(playerId, name, claimedPrints) => {
            selectPlayer(playerId);
            setSheet(null);
            setNotice(
              claimedPrints > 0
                ? `Jogador ${name} criado e selecionado; ${claimedPrints} prints antigos passaram para ele.`
                : `Jogador ${name} criado e selecionado.`,
            );
          }}
          onDeleted={(playerId, name) => {
            if (activePlayerId === playerId) selectPlayer(null);
            setNotice(`Jogador ${name} excluído, com os prints de runas dele.`);
          }}
          onClose={() => setSheet(null)}
        />
      )}

      {sheet?.type === "targets" && data && (
        <TargetsSheet
          counter={data.formations.find((f) => f.id === sheet.counterId)}
          defenses={defenses}
          monstersById={monstersById}
          onClose={() => setSheet(null)}
          onSaved={() => {
            setSheet(null);
            setNotice("Defesas alvo atualizadas.");
          }}
        />
      )}

      {detailMonsterId !== null && monstersById.get(detailMonsterId) && (
        <MonsterDetail
          monster={monstersById.get(detailMonsterId) as Monster}
          onClose={() => setDetailMonsterId(null)}
        />
      )}

      {showSettings && (
        <SettingsSheet
          onClose={() => setShowSettings(false)}
          onSaved={() => void queryClient.invalidateQueries({ queryKey: ["state"] })}
        />
      )}

      {viewer && (
        <div className="fixed inset-0 z-[70] flex flex-col bg-black/95 pt-safe">
          <div className="flex items-center justify-between gap-2 px-4 py-3">
            <p className="truncate font-display font-bold text-white">{viewer.title}</p>
            <button
              type="button"
              aria-label="Fechar imagem"
              onClick={() => setViewer(null)}
              className="rounded-full bg-white/10 p-2 text-white"
            >
              <X size={20} aria-hidden />
            </button>
          </div>
          <div className="flex flex-1 items-center justify-center overflow-auto px-2 pb-safe">
            <img src={viewer.url} alt={viewer.title} className="max-h-full max-w-full object-contain" />
          </div>
        </div>
      )}

      {confirmDelete && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 sm:items-center" role="dialog" aria-modal="true" aria-label="Confirmar exclusão">
          <div className="w-full max-w-md rounded-t-3xl bg-[var(--surface)] p-5 pb-safe sm:rounded-3xl">
            <h2 className="font-display text-xl font-bold">
              Excluir {confirmDelete.kind === "defense" ? "esta defesa" : "este counter"}?
            </h2>
            <p className="mt-2 text-sm text-[var(--dim)]">
              {formationTitle(confirmDelete)} — os prints de runas e artefatos dela, de
              todos os jogadores, também serão apagados.
              {confirmDelete.kind === "defense" && confirmDelete.counterIds.length > 0
                ? ` ${confirmDelete.counterIds.length} counter(s) ligado(s) a ela perderão esse alvo, junto com as runas específicas contra ela.`
                : ""}
            </p>
            <div className="mt-5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="rounded-xl border border-[var(--border)] py-3 font-display font-bold"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => deleteMutation.mutate(confirmDelete.id)}
                disabled={deleteMutation.isPending}
                className="rounded-xl bg-[var(--danger)] py-3 font-display font-bold text-white disabled:opacity-50"
              >
                {deleteMutation.isPending ? "Excluindo…" : "Excluir"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-3xl border border-dashed border-[var(--border)] bg-[var(--surface)] px-5 py-12 text-center">
      <Shield size={36} className="mx-auto text-[var(--dim)]" aria-hidden />
      <h2 className="mt-3 font-display text-xl font-bold">{title}</h2>
      <p className="mx-auto mt-1 max-w-sm text-sm text-[var(--dim)]">{body}</p>
    </div>
  );
}

function FormationCard({
  formation,
  monstersById,
  formations,
  activePlayer,
  playersById,
  contextDefenseId,
  onMonster,
  onPrints,
  onEdit,
  onDelete,
  onViewPrint,
  onShowCounters,
  onAddCounter,
  onManageTargets,
  onFilterTarget,
}: {
  formation: Formation;
  monstersById: Map<number, Monster>;
  formations: Formation[];
  activePlayer: Player | null;
  playersById: Map<number, Player>;
  /** Defesa alvo do filtro atual (só counters): contagens do conjunto contra ela. */
  contextDefenseId: number | null;
  onMonster: (id: number) => void;
  onPrints: (position: number) => void;
  onEdit: () => void;
  onDelete: () => void;
  onViewPrint: (url: string) => void;
  onShowCounters?: () => void;
  onAddCounter?: () => void;
  onManageTargets?: () => void;
  onFilterTarget?: (defenseId: number) => void;
}) {
  const targets = formation.targetIds
    .map((id) => formations.find((f) => f.id === id))
    .filter((f): f is Formation => Boolean(f));
  const creator =
    formation.createdByPlayerId !== null
      ? playersById.get(formation.createdByPlayerId)
      : undefined;
  const [openSlot, setOpenSlot] = useState<SlotRule | null>(null);
  const ownPrints = activePlayer
    ? formation.prints.filter((pr) => pr.playerId === activePlayer.id)
    : [];
  const ownArtifacts = activePlayer
    ? formation.artifactNotes.filter((n) => n.playerId === activePlayer.id)
    : [];
  const ownSets = [...ownPrints, ...ownArtifacts];
  const hasVariants = ownSets.some((entry) => entry.contextDefenseId !== null);
  const hasSpecific =
    contextDefenseId !== null && ownSets.some((entry) => entry.contextDefenseId === contextDefenseId);
  const runeNote = activePlayer
    ? effectiveRuneNote(formation, activePlayer.id, contextDefenseId)
    : "";

  return (
    <article className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-3 shadow-sm">
      <div className="grid grid-cols-3 gap-2">
        {formation.monsterIds.map((monsterId, position) => {
          const monster = monstersById.get(monsterId);
          const filled = activePlayer
            ? hasSet(formation, activePlayer.id, position, contextDefenseId)
            : false;
          if (!monster) {
            return (
              <div key={position} className="rounded-2xl bg-[var(--surface2)] p-2 text-center text-xs text-[var(--dim)]">
                Monstro #{monsterId}
              </div>
            );
          }
          const el = elementInfo(monster.element);
          const isLeader = position === 0;
          const isAny = monster.id === ANY_MONSTER.id;
          const rule = formation.slotRules[position] ?? null;
          return (
            <div
              key={position}
              className={`relative rounded-2xl p-2 text-center ${
                isLeader
                  ? "bg-[var(--surface2)] shadow-[inset_0_0_0_2px_var(--accent)]"
                  : "bg-[var(--surface2)]/60"
              }`}
            >
              {isLeader && (
                <span className="absolute -top-2 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-[var(--accent)] px-2 py-0.5 font-display text-[11px] font-bold tracking-wider text-[var(--on-accent)]">
                  <Crown size={11} aria-hidden /> LÍDER
                </span>
              )}
              {rule && (
                <ExceptionIcons exceptIds={rule.exceptIds} monstersById={monstersById} below={isLeader} small />
              )}
              <button
                type="button"
                aria-label={
                  !isAny
                    ? `Ver habilidades de ${monster.name}`
                    : rule
                      ? "Qualquer monstro: ver exceções e observação"
                      : "Qualquer monstro"
                }
                disabled={isAny && !rule}
                onClick={() => (isAny ? setOpenSlot(rule) : onMonster(monster.id))}
                className="mt-2.5 flex w-full flex-col items-center gap-1"
              >
                <MonsterIcon monster={monster} sizeClass="h-9 w-9 sm:h-10 sm:w-10" />
                <span className="w-full truncate font-display text-base font-bold leading-tight">
                  {monster.name}
                </span>
                <span className="flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: el.color }}>
                  {el.label}
                  <Stars count={monster.stars} />
                </span>
                {rule?.note && (
                  <span className="line-clamp-3 w-full break-words text-[11px] leading-tight text-[var(--dim)]">
                    {rule.note}
                  </span>
                )}
              </button>
              {!isAny && (
                <button
                  type="button"
                  aria-label={
                    activePlayer
                      ? `Runas e artefatos de ${monster.name} no conjunto de ${activePlayer.name} (${filled ? "preenchido" : "vazio"})`
                      : `Runas e artefatos de ${monster.name} — selecione um jogador primeiro`
                  }
                  onClick={() => onPrints(position)}
                  className={`mt-1.5 flex w-full items-center justify-center gap-1 rounded-lg px-1 py-1 text-[11px] font-semibold ${
                    filled
                      ? "bg-[var(--accent)]/20 text-[var(--accent-strong)]"
                      : "text-[var(--dim)]"
                  }`}
                >
                  {filled ? <Check size={12} aria-hidden /> : <ImagePlus size={12} aria-hidden />}
                  Runas
                </button>
              )}
            </div>
          );
        })}
      </div>

      {openSlot && (
        <AnySlotDetail
          rule={openSlot}
          monstersById={monstersById}
          onMonster={onMonster}
          onClose={() => setOpenSlot(null)}
        />
      )}

      {formation.kind === "counter" && (
        <div className="mt-3">
          <p className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">
            <Target size={12} aria-hidden /> Contra
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {targets.length === 0 && (
              <span className="text-sm text-[var(--danger)]">Sem defesa alvo — ligue a uma defesa.</span>
            )}
            {targets.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-label={`Filtrar counters contra ${monsterNames(t, monstersById, ", ")}`}
                onClick={() => onFilterTarget?.(t.id)}
                className="flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface2)] py-1 pl-1 pr-2.5 text-xs font-semibold"
              >
                <span className="flex -space-x-1.5">
                  {t.monsterIds.map((id, i) => {
                    const m = monstersById.get(id);
                    return m ? (
                      <MonsterIcon key={i} monster={m} sizeClass="h-6 w-6 rounded-md" />
                    ) : null;
                  })}
                </span>
                {monsterNames(t, monstersById)}
              </button>
            ))}
          </div>
        </div>
      )}

      {formation.notes && (
        <p className="mt-3 whitespace-pre-wrap rounded-xl bg-[var(--surface2)]/70 px-3 py-2 text-sm">
          {formation.notes}
        </p>
      )}

      {activePlayer && formation.kind === "counter" && contextDefenseId === null && hasVariants && (
        <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-[var(--accent-strong)]">
          <Layers size={13} aria-hidden />
          As runas de {activePlayer.name} variam por defesa alvo — filtre por uma
          defesa ou abra “Runas” para ver cada conjunto.
        </p>
      )}
      {activePlayer && hasSpecific && (
        <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-[var(--accent-strong)]">
          <Layers size={13} aria-hidden />
          {activePlayer.name} tem conjunto específico contra esta defesa (o resto usa o geral).
        </p>
      )}
      {activePlayer && runeNote && (
        <p className="mt-2 flex items-start gap-1.5 text-sm text-[var(--dim)]">
          <PlayerAvatar player={activePlayer} sizeClass="mt-0.5 h-5 w-5 text-[10px]" />
          <span className="min-w-0 whitespace-pre-wrap">
            <strong className="text-[var(--text)]">{activePlayer.name}:</strong> {runeNote}
          </span>
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-[var(--border)] pt-3">
        {formation.kind === "defense" && (
          <>
            <button
              type="button"
              onClick={onShowCounters}
              className="flex items-center gap-1.5 rounded-lg bg-[var(--surface2)] px-2.5 py-2 text-xs font-bold"
            >
              <Swords size={14} aria-hidden />
              {formation.counterIds.length} counter{formation.counterIds.length === 1 ? "" : "s"}
            </button>
            <button
              type="button"
              onClick={onAddCounter}
              className="flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-2 text-xs font-bold text-[var(--on-accent)]"
            >
              <Plus size={14} aria-hidden /> Counter
            </button>
          </>
        )}
        {formation.kind === "counter" && (
          <button
            type="button"
            onClick={onManageTargets}
            className="flex items-center gap-1.5 rounded-lg bg-[var(--surface2)] px-2.5 py-2 text-xs font-bold"
          >
            <Target size={14} aria-hidden /> Defesas alvo
          </button>
        )}
        {formation.sourcePrintUrl && (
          <button
            type="button"
            aria-label="Ver print de referência da formação"
            onClick={() => onViewPrint(formation.sourcePrintUrl as string)}
            className="flex items-center gap-1.5 rounded-lg bg-[var(--surface2)] px-2.5 py-2 text-xs font-bold"
          >
            <Eye size={14} aria-hidden /> Print
          </button>
        )}
        <span className="flex-1" />
        {creator && (
          <span className="flex items-center gap-1 text-[11px] font-semibold text-[var(--dim)]">
            <PlayerAvatar player={creator} sizeClass="h-5 w-5 text-[10px]" />
            por {creator.name}
          </span>
        )}
        <button
          type="button"
          aria-label="Editar formação"
          onClick={onEdit}
          className="flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs font-bold text-[var(--dim)]"
        >
          <Pencil size={14} aria-hidden /> Editar
        </button>
        <button
          type="button"
          aria-label="Excluir formação"
          onClick={onDelete}
          className="flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs font-bold text-[var(--danger)]"
        >
          <Trash2 size={14} aria-hidden /> Excluir
        </button>
      </div>
    </article>
  );
}

function SheetShell({
  title,
  onClose,
  children,
  zIndex = 40,
  tall = false,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  zIndex?: number;
  /** Altura fixa: o topo não desce quando o conteúdo diminui (ex.: durante uma busca). */
  tall?: boolean;
}) {
  return (
    <div
      className="fixed inset-0 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      style={{ zIndex }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className={`flex max-h-[92dvh] ${tall ? "h-[92dvh]" : ""} w-full max-w-2xl flex-col rounded-t-3xl bg-[var(--surface)] pb-safe shadow-xl sm:rounded-3xl`}>
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3">
          <h2 className="font-display text-xl font-bold tracking-wide">{title}</h2>
          <button
            type="button"
            aria-label="Fechar"
            onClick={onClose}
            className="rounded-full bg-[var(--surface2)] p-2"
          >
            <X size={18} aria-hidden />
          </button>
        </div>
        <div className="overflow-y-auto px-4 py-4">{children}</div>
      </div>
    </div>
  );
}

function SlotPickerBox({
  monster,
  isLeader,
  onClick,
  label,
  exceptIds,
  monstersById,
}: {
  exceptIds: number[];
  monstersById: Map<number, Monster>;
  monster: Monster | null;
  isLeader: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <div className="text-center">
      <button
        type="button"
        aria-label={label}
        onClick={onClick}
        className={`relative flex w-full flex-col items-center gap-1 rounded-2xl p-2 ${
          isLeader
            ? "bg-[var(--surface2)] shadow-[inset_0_0_0_2px_var(--accent)]"
            : "bg-[var(--surface2)]/60"
        } ${monster ? "" : "border-2 border-dashed border-[var(--border)]"}`}
      >
        {isLeader && (
          <span className="absolute -top-2 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-[var(--accent)] px-2 py-0.5 font-display text-[11px] font-bold tracking-wider text-[var(--on-accent)]">
            <Crown size={11} aria-hidden /> LÍDER
          </span>
        )}
        {monster?.id === ANY_MONSTER.id && (
          <ExceptionIcons exceptIds={exceptIds} monstersById={monstersById} below={isLeader} />
        )}
        {monster ? (
          <>
            <MonsterIcon monster={monster} sizeClass="mt-1 h-[4.5rem] w-[4.5rem]" />
            <span className="w-full truncate font-display text-base font-bold leading-tight">
              {monster.name}
            </span>
            <span
              className="flex items-center gap-1.5 text-[11px] font-semibold"
              style={{ color: elementInfo(monster.element).color }}
            >
              {elementInfo(monster.element).label}
              <Stars count={monster.stars} />
            </span>
          </>
        ) : (
          <>
            <span className="mt-3 flex h-[4.5rem] w-[4.5rem] items-center justify-center rounded-xl bg-[var(--bg)] text-[var(--dim)]">
              <Plus size={28} aria-hidden />
            </span>
            <span className="font-display text-base font-bold text-[var(--dim)]">Escolher</span>
            <span className="text-[11px] text-[var(--dim)]">toque para buscar</span>
          </>
        )}
      </button>
    </div>
  );
}

/** Exceções do slot livre: ícones pequenos flutuando no topo da caixinha. */
function ExceptionIcons({
  exceptIds,
  monstersById,
  below,
  small = false,
}: {
  exceptIds: number[];
  monstersById: Map<number, Monster>;
  /** Desce um pouco para não cobrir o selo de líder. */
  below: boolean;
  /** Versão dos cards, onde o ícone do monstro é menor. */
  small?: boolean;
}) {
  if (exceptIds.length === 0) return null;
  const monsters = exceptIds.map((id) => monstersById.get(id)).filter((m): m is Monster => Boolean(m));
  const shown = monsters.length > 3 ? monsters.slice(0, 2) : monsters;
  return (
    <span
      role="img"
      aria-label={`Exceto ${monsters.map((m) => m.name).join(", ")}`}
      className={`pointer-events-none absolute inset-x-0 z-10 flex justify-center gap-0.5 ${below ? "top-3" : "-top-2.5"}`}
    >
      {shown.map((m) => (
        <span key={m.id} className="relative block rounded-lg bg-[var(--surface)] p-0.5 shadow-md">
          <MonsterIcon monster={m} sizeClass={small ? "h-[1.125rem] w-[1.125rem] !rounded-md" : "h-7 w-7"} />
          <span className={`absolute -right-1 -top-1 flex items-center justify-center rounded-full bg-[var(--danger)] text-white ${small ? "h-2.5 w-2.5" : "h-3.5 w-3.5"}`}>
            <X size={small ? 8 : 10} strokeWidth={4} aria-hidden />
          </span>
        </span>
      ))}
      {monsters.length > shown.length && (
        <span className={`flex items-center justify-center rounded-lg bg-[var(--danger)] px-1 text-xs font-bold text-white shadow-md ${small ? "h-[1.375rem] min-w-[1.375rem]" : "h-8 min-w-8"}`}>
          +{monsters.length - shown.length}
        </span>
      )}
    </span>
  );
}

/** Quadro de um slot "qualquer monstro" no formulário: exceções + observação. */
function AnySlotEditor({
  position,
  rule,
  monstersById,
  onChange,
  onAddExceptions,
}: {
  position: number;
  rule: SlotRule;
  monstersById: Map<number, Monster>;
  onChange: (rule: SlotRule) => void;
  onAddExceptions: () => void;
}) {
  const slotName = position === 0 ? "Líder" : `${position + 1}º monstro`;
  return (
    <section
      aria-label={`Slot livre: ${slotName}`}
      className="mt-3 rounded-2xl border border-[var(--border)] bg-[var(--surface2)]/50 p-3"
    >
      <h3 className="font-display text-sm font-bold">{slotName}: qualquer monstro</h3>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <span className="text-xs font-bold tracking-wide text-[var(--danger)]">EXCEÇÕES</span>
        {rule.exceptIds.map((id) => {
          const m = monstersById.get(id);
          if (!m) return null;
          return (
            <button
              key={id}
              type="button"
              aria-label={`Remover exceção ${m.name}`}
              onClick={() => onChange({ ...rule, exceptIds: rule.exceptIds.filter((x) => x !== id) })}
              className="flex items-center gap-1 rounded-full bg-[var(--surface)] py-0.5 pl-0.5 pr-2 text-xs font-semibold"
            >
              <MonsterIcon monster={m} sizeClass="h-6 w-6" />
              {m.name}
              <X size={12} className="text-[var(--danger)]" aria-hidden />
            </button>
          );
        })}
        <button
          type="button"
          onClick={onAddExceptions}
          className="flex items-center gap-1 rounded-full border border-dashed border-[var(--border)] px-2.5 py-1 text-xs font-bold"
        >
          <Plus size={12} aria-hidden /> Adicionar exceções
        </button>
      </div>
      <textarea
        aria-label={`Observação do slot: ${slotName}`}
        value={rule.note}
        onChange={(e) => onChange({ ...rule, note: e.target.value })}
        rows={1}
        placeholder="Observação só deste slot (opcional)"
        className="mt-2 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-base outline-none placeholder:text-[var(--dim)] focus:border-[var(--accent)]"
      />
    </section>
  );
}

/** Lista completa das exceções e a observação de um slot livre já cadastrado. */
function AnySlotDetail({
  rule,
  monstersById,
  onMonster,
  onClose,
}: {
  rule: SlotRule;
  monstersById: Map<number, Monster>;
  onMonster: (id: number) => void;
  onClose: () => void;
}) {
  return (
    <SheetShell title="QUALQUER MONSTRO" onClose={onClose}>
      {rule.exceptIds.length > 0 && (
        <>
          <h3 className="font-display text-base font-bold text-[var(--danger)]">EXCEÇÕES</h3>
          <div className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-6">
            {rule.exceptIds.map((id) => {
              const m = monstersById.get(id);
              return m ? (
                <button
                  key={id}
                  type="button"
                  aria-label={`Ver habilidades de ${m.name}`}
                  onClick={() => onMonster(id)}
                  className="flex flex-col items-center gap-1 rounded-2xl bg-[var(--surface2)]/70 p-1.5"
                >
                  <MonsterIcon monster={m} sizeClass="h-14 w-14" />
                  <span className="w-full truncate text-center font-display text-[13px] font-bold">{m.name}</span>
                </button>
              ) : null;
            })}
          </div>
        </>
      )}
      {rule.note && (
        <>
          <h3 className="mt-4 font-display text-base font-bold">Observação deste slot</h3>
          <p className="mt-1 whitespace-pre-wrap text-sm">{rule.note}</p>
        </>
      )}
    </SheetShell>
  );
}

type MonsterSort = "name" | "newest";
const MONSTER_SORT_KEY = "siege-monster-sort";

/**
 * Ordem de lançamento aproximada (maior = mais novo). O swgt.io não informa
 * datas, mas o número da família no jogo (id sem os 2 últimos dígitos) cresce a
 * cada lançamento. O Homunculus usa ids 100xxxx fora da sequência; a posição
 * dele vem da numeração do ícone (0042 e 0044, junto das famílias 212 e 217).
 */
function releaseOrder(id: number): number {
  const family = Math.floor(id / 100);
  if (family === 10001) return 212.5;
  if (family === 10002) return 217.5;
  return family;
}

/** "newest": mais estrelas primeiro e, em cada grupo, do mais novo ao mais antigo. */
function sortMonsters(monsters: Monster[], sort: MonsterSort): Monster[] {
  const elementIndex = (m: Monster) => ELEMENTS.findIndex((el) => el.key === m.element);
  return [...monsters].sort(
    (a, b) =>
      (sort === "newest"
        ? b.stars - a.stars ||
          releaseOrder(b.id) - releaseOrder(a.id) ||
          elementIndex(a) - elementIndex(b)
        : 0) || a.name.localeCompare(b.name, "pt-BR"),
  );
}

/** Busca, filtros, ordenação e grade de monstros; usado no seletor e no Guia de Dupes. */
function MonsterBrowser({
  monsters,
  verb,
  onPick,
  onMonsterDetail,
  excludedIds = [],
  markedIds,
  autoFocus = false,
  inPage = false,
  badge,
  children,
}: {
  monsters: Monster[];
  /** Ação do toque, lida por leitores de tela: "Escolher Riley (Vento)". */
  verb: string;
  onPick: (monster: Monster) => void;
  onMonsterDetail: (id: number) => void;
  excludedIds?: number[];
  markedIds?: number[];
  autoFocus?: boolean;
  /** Fora de uma janela: ao digitar, a página rola até a busca ficar no topo. */
  inPage?: boolean;
  badge?: (monster: Monster) => React.ReactNode;
  /** Conteúdo entre os filtros e a grade. */
  children?: React.ReactNode;
}) {
  const [search, setSearch] = useState("");
  const [element, setElement] = useState<string>("all");
  const [stars, setStars] = useState<number | null>(null);
  const [only2A, setOnly2A] = useState(false);
  const [sort, setSort] = useState<MonsterSort>(() => {
    try {
      return localStorage.getItem(MONSTER_SORT_KEY) === "newest" ? "newest" : "name";
    } catch {
      return "name";
    }
  });
  const chooseSort = (value: MonsterSort) => {
    setSort(value);
    try {
      localStorage.setItem(MONSTER_SORT_KEY, value);
    } catch {
      // sem localStorage, a escolha vale só nesta tela
    }
  };
  const sorted = useMemo(() => sortMonsters(monsters, sort), [monsters, sort]);
  const q = normalize(search);
  const rootRef = useRef<HTMLDivElement>(null);
  const [showFilters, setShowFilters] = useState(false);
  const typing = q !== "";
  const activeFilters = Number(element !== "all") + Number(stars !== null) + Number(only2A);
  const clearFilters = () => {
    setElement("all");
    setStars(null);
    setOnly2A(false);
  };

  // A cada letra, volta para o começo dos resultados com a busca no topo.
  useLayoutEffect(() => {
    const root = rootRef.current;
    const scroller = root?.closest<HTMLElement>(".overflow-y-auto");
    if (!q || !root || !scroller) return;
    scroller.scrollTop += root.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  }, [q]);

  /** Nome que começa com o texto, depois palavra do nome, meio do nome e, por fim, família. */
  const matchRank = (m: Monster) => {
    const name = normalize(m.name);
    if (name.startsWith(q)) return 0;
    if (name.includes(` ${q}`)) return 1;
    return name.includes(q) ? 2 : 3;
  };
  const matches = sorted.filter(
    (m) =>
      (element === "all" || m.element === element) &&
      (stars === null || m.stars === stars) &&
      (!only2A || isSecondAwakened(m.id)) &&
      (!q || normalize(`${m.name} ${m.family}`).includes(q)),
  );
  const filtered = typing ? [0, 1, 2, 3].flatMap((rank) => matches.filter((m) => matchRank(m) === rank)) : matches;
  const shown = filtered.slice(0, 400);

  return (
    <div ref={rootRef} className={inPage && typing ? "min-h-dvh" : ""}>
      <div
        className={`sticky -top-4 z-10 -mx-4 -mt-4 px-4 pb-2 pt-4 ${inPage ? "bg-[var(--bg)]" : "bg-[var(--surface)]"}`}
      >
        <div className="relative">
          <Search
            size={18}
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]"
          />
          <input
            aria-label="Buscar monstro pelo nome"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            enterKeyHint="search"
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            placeholder="Nome do monstro ou família…"
            autoFocus={autoFocus}
            className={`w-full rounded-xl border border-[var(--border)] py-2.5 pl-10 pr-11 text-base outline-none placeholder:text-[var(--dim)] focus:border-[var(--accent)] ${inPage ? "bg-[var(--surface)]" : "bg-[var(--bg)]"}`}
          />
          {search && (
            <button
              type="button"
              aria-label="Limpar busca"
              onClick={() => setSearch("")}
              className="absolute right-1 top-1/2 -translate-y-1/2 rounded-lg p-2.5 text-[var(--dim)]"
            >
              <X size={18} aria-hidden />
            </button>
          )}
        </div>
        {typing && (
          <div className="mt-2 flex items-center justify-between gap-2 text-sm text-[var(--dim)]">
            <span role="status">
              {filtered.length} {filtered.length === 1 ? "monstro" : "monstros"}
            </span>
            <button
              type="button"
              aria-expanded={showFilters}
              onClick={() => setShowFilters(!showFilters)}
              className={`flex items-center gap-1 rounded-full px-3 py-1 font-bold ${
                activeFilters > 0 ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface2)]"
              }`}
            >
              Filtros{activeFilters > 0 ? ` (${activeFilters})` : ""}
              <ChevronDown size={14} aria-hidden className={showFilters ? "rotate-180" : ""} />
            </button>
          </div>
        )}
      </div>
      {(!typing || showFilters) && (
        <>
      <div className="mt-1 flex flex-wrap gap-1.5" role="group" aria-label="Filtrar por elemento">
        <button
          type="button"
          aria-pressed={element === "all"}
          onClick={() => setElement("all")}
          className={`rounded-full px-3 py-1.5 font-display text-sm font-bold ${
            element === "all"
              ? "bg-[var(--accent)] text-[var(--on-accent)]"
              : "bg-[var(--surface2)] text-[var(--dim)]"
          }`}
        >
          Todos
        </button>
        {ELEMENTS.map((el) => (
          <button
            key={el.key}
            type="button"
            aria-pressed={element === el.key}
            onClick={() => setElement(el.key)}
            className="rounded-full px-3 py-1.5 font-display text-sm font-bold"
            style={
              element === el.key
                ? { background: el.color, color: "#101828" }
                : { background: `${el.color}26`, color: el.color }
            }
          >
            {el.label}
          </button>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filtrar por estrelas">
        {[null, 5, 4, 3, 2, 1].map((value) => (
          <button
            key={value ?? "all"}
            type="button"
            aria-pressed={stars === value}
            aria-label={value === null ? "Todas as estrelas" : `${value} estrela${value > 1 ? "s" : ""}`}
            onClick={() => setStars(value)}
            className={`rounded-full px-2.5 py-1.5 font-display text-sm font-bold ${
              stars === value
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "bg-[var(--surface2)] text-[var(--dim)]"
            }`}
          >
            {value === null ? "Todas ★" : `${value}★`}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={only2A}
          aria-label="Só 2º despertar (2A)"
          onClick={() => setOnly2A(!only2A)}
          className={`rounded-full px-2.5 py-1.5 font-display text-sm font-bold ${
            only2A
              ? "bg-[var(--accent)] text-[var(--on-accent)]"
              : "bg-[var(--surface2)] text-[var(--dim)]"
          }`}
        >
          2A
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Ordenar monstros">
        <span className="text-sm text-[var(--dim)]">Ordenar:</span>
        {([["name", "A–Z"], ["newest", "Mais novos"]] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={sort === value}
            onClick={() => chooseSort(value)}
            className={`rounded-full px-3 py-1.5 font-display text-sm font-bold ${
              sort === value
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "bg-[var(--surface2)] text-[var(--dim)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

        </>
      )}

      {!typing && children}

      {monsters.length === 0 ? (
        <p className="py-10 text-center text-sm text-[var(--dim)]">
          Catálogo de monstros ainda sincronizando com o swgt.io… feche e aguarde alguns segundos.
        </p>
      ) : filtered.length === 0 ? (
        <div className="py-6 text-center text-sm text-[var(--dim)]">
          <p>{activeFilters > 0 ? "Nenhum monstro com esses filtros." : "Nenhum monstro com esse nome."}</p>
          {activeFilters > 0 && (
            <button
              type="button"
              onClick={clearFilters}
              className="mt-2 rounded-lg bg-[var(--surface2)] px-3 py-2 font-bold text-[var(--text)]"
            >
              Limpar filtros
            </button>
          )}
        </div>
      ) : (
        <>
          <div className={`${typing ? "mt-2" : "mt-4"} grid grid-cols-4 gap-2 sm:grid-cols-6`}>
            {shown.map((m) => {
              const excluded = excludedIds.includes(m.id);
              const marked = markedIds?.includes(m.id) ?? false;
              return (
                <div key={m.id} className={`relative ${excluded ? "opacity-35" : ""}`}>
                  <button
                    type="button"
                    disabled={excluded}
                    aria-label={`${verb} ${m.name} (${elementInfo(m.element).label})`}
                    aria-pressed={markedIds ? marked : undefined}
                    onClick={() => onPick(m)}
                    className={`flex w-full flex-col items-center gap-1 rounded-2xl p-1.5 ${
                      marked
                        ? "bg-[var(--danger)]/20 shadow-[inset_0_0_0_2px_var(--danger)]"
                        : "bg-[var(--surface2)]/70"
                    }`}
                  >
                    <MonsterIcon monster={m} sizeClass="h-14 w-14" />
                    <span className="w-full truncate text-center font-display text-[13px] font-bold leading-tight">
                      {m.name}
                    </span>
                    <Stars count={m.stars} />
                    {badge?.(m)}
                  </button>
                  <button
                    type="button"
                    aria-label={`Habilidades de ${m.name}`}
                    onClick={() => onMonsterDetail(m.id)}
                    className="absolute right-0.5 top-0.5 rounded-full bg-black/45 p-1 text-white"
                  >
                    <Info size={12} aria-hidden />
                  </button>
                </div>
              );
            })}
          </div>
          {filtered.length > shown.length && (
            <p className="mt-3 text-center text-xs text-[var(--dim)]">
              Mostrando {shown.length} de {filtered.length} — refine a busca ou filtre por elemento ou estrelas.
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** Três caixas para montar a defesa inimiga e achar os counters dela. */
function DefenseFinder({
  slots,
  monstersById,
  onPick,
  onClear,
  onClearAll,
}: {
  slots: FinderSlots;
  monstersById: Map<number, Monster>;
  onPick: (position: number) => void;
  onClear: (position: number) => void;
  onClearAll: () => void;
}) {
  return (
    <section
      aria-label="Encontrar counters para uma defesa"
      className="mx-auto mb-5 max-w-md rounded-3xl border border-[var(--accent)]/60 bg-[var(--surface)] p-3 text-center"
    >
      <h2 className="font-display text-base font-bold">Qual defesa você quer vencer?</h2>
      <div className="mt-4 grid grid-cols-3 gap-2">
        {slots.map((id, position) => {
          const monster = id !== null ? monstersById.get(id) : undefined;
          const slotName = position === 0 ? "líder" : `${position + 1}º monstro`;
          return (
            <div key={position} className="relative">
              <button
                type="button"
                aria-label={monster ? `Trocar ${slotName} da defesa: ${monster.name}` : `Escolher ${slotName} da defesa`}
                onClick={() => onPick(position)}
                className={`flex h-full w-full flex-col items-center gap-1 rounded-2xl border-2 px-1 pb-2 pt-3 ${
                  position === 0 ? "border-[var(--accent)]" : "border-[var(--border)]"
                } ${monster ? "bg-[var(--surface2)]" : "border-dashed bg-[var(--surface2)]/50"}`}
              >
                {monster ? (
                  <MonsterIcon monster={monster} sizeClass="h-12 w-12" />
                ) : (
                  <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--bg)] text-[var(--dim)]">
                    <Plus size={22} aria-hidden />
                  </span>
                )}
                <span className={`w-full truncate font-display text-sm font-bold ${monster ? "" : "text-[var(--dim)]"}`}>
                  {monster?.name ?? "Escolher"}
                </span>
              </button>
              {position === 0 && (
                <span className="pointer-events-none absolute -top-2 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-[var(--accent)] px-2 py-0.5 font-display text-[10px] font-bold text-[var(--on-accent)]">
                  <Crown size={10} aria-hidden /> LÍDER
                </span>
              )}
              {monster && (
                <button
                  type="button"
                  aria-label={`Tirar ${monster.name} da procura`}
                  onClick={() => onClear(position)}
                  className="absolute right-0 top-0 rounded-full p-1.5 text-[var(--dim)]"
                >
                  <X size={14} aria-hidden />
                </button>
              )}
            </div>
          );
        })}
      </div>
      {slots.some((id) => id !== null) ? (
        <button
          type="button"
          onClick={onClearAll}
          className="mt-2 rounded-lg px-3 py-1.5 text-xs font-bold text-[var(--accent-strong)]"
        >
          Limpar e ver todos os counters
        </button>
      ) : (
        <p className="mt-2 text-xs text-[var(--dim)]">Escolha de 1 a 3 monstros para ver os counters.</p>
      )}
    </section>
  );
}

function MonsterPicker({
  monsters,
  excludedIds,
  onPick,
  onClose,
  onMonsterDetail,
  exceptions,
  allowAny = true,
}: {
  monsters: Monster[];
  excludedIds: number[];
  /** Modo exceções: cada toque marca/desmarca e a tela só fecha em "Concluir". */
  exceptions?: number[];
  /** Mostra o botão "Qualquer monstro". */
  allowAny?: boolean;
  onPick: (monster: Monster) => void;
  onClose: () => void;
  onMonsterDetail: (id: number) => void;
}) {
  return (
    <SheetShell title={exceptions ? "ESCOLHER EXCEÇÕES" : "ESCOLHER MONSTRO"} onClose={onClose} zIndex={50} tall>
      <MonsterBrowser
        monsters={monsters}
        verb={exceptions ? "Exceto" : "Escolher"}
        onPick={onPick}
        onMonsterDetail={onMonsterDetail}
        excludedIds={excludedIds}
        markedIds={exceptions}
        autoFocus
      >
        {!exceptions && allowAny && (
          <button
            type="button"
            aria-label="Qualquer monstro: deixar esta posição livre"
            onClick={() => onPick(ANY_MONSTER)}
            className="mt-3 flex w-full items-center gap-3 rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--surface2)]/60 p-2 text-left"
          >
            <MonsterIcon monster={ANY_MONSTER} sizeClass="h-11 w-11 shrink-0" />
            <span>
              <span className="block font-display text-base font-bold leading-tight">Qualquer monstro</span>
              <span className="block text-xs text-[var(--dim)]">Deixa esta posição livre na formação</span>
            </span>
          </button>
        )}
      </MonsterBrowser>
      {exceptions && (
        <button
          type="button"
          onClick={onClose}
          className="sticky bottom-0 mt-4 w-full rounded-2xl bg-[var(--accent)] py-3 font-display text-lg font-bold text-[var(--on-accent)] shadow-lg"
        >
          CONCLUIR ({exceptions.length} {exceptions.length === 1 ? "exceção" : "exceções"})
        </button>
      )}
    </SheetShell>
  );
}

/** "✅ 3 ❌ 1"; nada enquanto ninguém opinou. */
function DupeSummary({ votes }: { votes: DupeVote[] }) {
  if (votes.length === 0) return null;
  const yes = votes.filter((v) => v.worth).length;
  const no = votes.length - yes;
  return (
    <span className="text-[11px] font-bold" aria-label={`Dupe vale a pena: ${yes} sim, ${no} não`}>
      {yes > 0 && `✅ ${yes}`} {no > 0 && `❌ ${no}`}
    </span>
  );
}

/** Opinião editável do jogador atual sobre os dupes de um monstro. */
function DupeVoteEditor({
  monsterId,
  player,
  saved,
}: {
  monsterId: number;
  player: Player;
  saved: DupeVote | undefined;
}) {
  const queryClient = useQueryClient();
  const [worth, setWorth] = useState<boolean | null>(saved?.worth ?? null);
  const [count, setCount] = useState(saved?.count ?? 1);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const changed = worth !== (saved?.worth ?? null) || (worth === true && count !== saved?.count);

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      await api.setDupeVote({
        monsterId,
        playerId: player.id,
        vote: worth === null ? null : { worth, count: worth ? count : null },
      });
      await queryClient.invalidateQueries({ queryKey: ["state"] });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui salvar. Tente de novo.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-2 rounded-2xl border border-[var(--accent)]/60 bg-[var(--surface2)]/50 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <PlayerAvatar player={player} />
        <strong className="min-w-0 flex-1 truncate">{player.name}</strong>
        {([[true, "✅", "Sim, vale a pena"], [false, "❌", "Não vale a pena"]] as const).map(
          ([value, icon, label]) => (
            <button
              key={icon}
              type="button"
              aria-label={label}
              aria-pressed={worth === value}
              disabled={saving}
              onClick={() => setWorth(worth === value ? null : value)}
              className={`rounded-xl border-2 px-4 py-1.5 text-xl ${
                worth === value
                  ? "border-[var(--accent)] bg-[var(--accent)]/20"
                  : "border-[var(--border)] bg-[var(--surface)] opacity-60"
              }`}
            >
              {icon}
            </button>
          ),
        )}
      </div>
      {worth === true && (
        <div className="mt-3 flex items-center gap-2">
          <span className="flex-1 text-sm font-bold">Quantos dupes?</span>
          <button
            type="button"
            aria-label="Menos um dupe"
            disabled={saving || count <= 1}
            onClick={() => setCount(count - 1)}
            className="rounded-lg bg-[var(--surface)] p-2 disabled:opacity-40"
          >
            <Minus size={16} aria-hidden />
          </button>
          <output aria-label="Quantidade de dupes" className="w-8 text-center font-display text-xl font-bold">
            {count}
          </output>
          <button
            type="button"
            aria-label="Mais um dupe"
            disabled={saving || count >= MAX_DUPES}
            onClick={() => setCount(count + 1)}
            className="rounded-lg bg-[var(--surface)] p-2 disabled:opacity-40"
          >
            <Plus size={16} aria-hidden />
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm font-medium text-[var(--danger)]">
          {error}
        </p>
      )}
      {changed && (
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] py-2.5 font-display font-bold text-[var(--on-accent)] disabled:opacity-50"
        >
          {saving && <Loader2 size={16} className="animate-spin" aria-hidden />}
          {worth === null ? "APAGAR MINHA OPINIÃO" : "SALVAR MINHA OPINIÃO"}
        </button>
      )}
    </div>
  );
}

function DupesSheet({
  monster,
  formations,
  votes,
  activePlayer,
  playersById,
  monstersById,
  onMonsterDetail,
  onChoosePlayer,
  onClose,
}: {
  monster: Monster;
  formations: Formation[];
  votes: DupeVote[];
  activePlayer: Player | null;
  playersById: Map<number, Player>;
  monstersById: Map<number, Monster>;
  onMonsterDetail: (id: number) => void;
  onChoosePlayer: () => void;
  onClose: () => void;
}) {
  const teams = formations.filter((f) => f.kind === "counter" && f.monsterIds.includes(monster.id));
  const others = votes.filter((v) => v.playerId !== activePlayer?.id && playersById.has(v.playerId));

  return (
    <SheetShell title="GUIA DE DUPES" onClose={onClose}>
      <div className="flex items-center gap-3">
        <MonsterIcon monster={monster} sizeClass="h-14 w-14" />
        <div className="min-w-0 flex-1">
          <p className="font-display text-xl font-bold leading-tight">{monster.name}</p>
          <p className="flex items-center gap-2 text-sm font-semibold" style={{ color: elementInfo(monster.element).color }}>
            {elementInfo(monster.element).label}
            <Stars count={monster.stars} />
          </p>
        </div>
        <button
          type="button"
          onClick={() => onMonsterDetail(monster.id)}
          className="flex items-center gap-1 rounded-lg bg-[var(--surface2)] px-2.5 py-2 text-xs font-bold"
        >
          <Info size={14} aria-hidden /> Skills
        </button>
      </div>

      <section className="mt-5" aria-label="Vale a pena ter dupe?">
        <h3 className="flex items-center justify-between gap-2 font-display text-base font-bold">
          Vale a pena ter dupe?
          <DupeSummary votes={votes} />
        </h3>
        {activePlayer ? (
          <DupeVoteEditor
            key={activePlayer.id}
            monsterId={monster.id}
            player={activePlayer}
            saved={votes.find((v) => v.playerId === activePlayer.id)}
          />
        ) : (
          <button
            type="button"
            onClick={onChoosePlayer}
            className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] py-2.5 font-display font-bold text-[var(--on-accent)]"
          >
            <Users size={16} aria-hidden /> Selecione seu jogador para opinar
          </button>
        )}
        {others.length > 0 && (
          <ul aria-label="Opinião dos outros jogadores" className="mt-2 space-y-1.5">
            {others.map((v) => {
              const player = playersById.get(v.playerId) as Player;
              return (
                <li key={v.playerId} className="flex items-center gap-2 rounded-xl bg-[var(--surface2)]/60 px-3 py-2 text-sm">
                  <PlayerAvatar player={player} sizeClass="h-6 w-6 text-[11px]" />
                  <span className="min-w-0 flex-1 truncate font-semibold">{player.name}</span>
                  <span className="font-bold">
                    {v.worth ? `✅ ${v.count} dupe${v.count === 1 ? "" : "s"}` : "❌ Não"}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="mt-5" aria-label="Times de ataque">
        <h3 className="font-display text-base font-bold">
          Times de ataque com {monster.name} ({teams.length})
        </h3>
        {teams.length === 0 && (
          <p className="mt-1 text-sm text-[var(--dim)]">Ninguém registrou um counter com este monstro ainda.</p>
        )}
        <ul className="mt-2 space-y-2">
          {teams.map((f) => {
            const creator = f.createdByPlayerId !== null ? playersById.get(f.createdByPlayerId) : undefined;
            const targets = formations.filter((d) => f.targetIds.includes(d.id));
            return (
              <li key={f.id} className="rounded-2xl bg-[var(--surface2)]/60 p-3">
                <div className="flex items-center gap-2">
                  <span className="flex shrink-0 gap-1">
                    {f.monsterIds.map((id, i) => {
                      const m = monstersById.get(id);
                      return m ? <MonsterIcon key={i} monster={m} sizeClass="h-9 w-9" /> : null;
                    })}
                  </span>
                  <span className="min-w-0 text-sm font-bold leading-tight">{monsterNames(f, monstersById)}</span>
                </div>
                {targets.length > 0 && (
                  <p className="mt-2 text-xs text-[var(--dim)]">
                    <strong>Contra:</strong> {targets.map((d) => monsterNames(d, monstersById)).join(" | ")}
                  </p>
                )}
                {f.notes && <p className="mt-1 whitespace-pre-wrap text-xs">{f.notes}</p>}
                {creator && (
                  <p className="mt-1.5 flex items-center gap-1 text-[11px] font-semibold text-[var(--dim)]">
                    <PlayerAvatar player={creator} sizeClass="h-4 w-4 text-[9px]" /> por {creator.name}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </SheetShell>
  );
}

const EMPTY_RULE: SlotRule = { exceptIds: [], note: "" };

function FormationForm({
  kind,
  editing,
  presetTargets,
  monsters,
  defenses,
  monstersById,
  activePlayer,
  onClose,
  onMonsterDetail,
  onSaved,
}: {
  kind: Kind;
  editing?: Formation;
  presetTargets: number[];
  monsters: Monster[];
  defenses: Formation[];
  monstersById: Map<number, Monster>;
  activePlayer: Player | null;
  onClose: () => void;
  onMonsterDetail: (id: number) => void;
  onSaved: (duplicate: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [slots, setSlots] = useState<(number | null)[]>(
    editing ? [...editing.monsterIds] : [null, null, null],
  );
  const [rules, setRules] = useState<SlotRules>(editing?.slotRules ?? [null, null, null]);
  const [cropPreviews, setCropPreviews] = useState<string[]>(["", "", ""]);
  const [notes, setNotes] = useState(editing?.notes ?? "");
  const [selectedTargets, setSelectedTargets] = useState<number[]>(presetTargets);
  const [showNewTarget, setShowNewTarget] = useState(false);
  const [targetSlots, setTargetSlots] = useState<(number | null)[]>([null, null, null]);
  const [targetRules, setTargetRules] = useState<SlotRules>([null, null, null]);
  const [picker, setPicker] = useState<{
    scope: "main" | "target";
    position: number;
    exceptions?: boolean;
  } | null>(null);
  const setRule = (scope: "main" | "target", position: number, rule: SlotRule) =>
    (scope === "main" ? setRules : setTargetRules)((prev) =>
      prev.map((r, i) => (i === position ? rule : r)),
    );
  const pickerRule = (picker && (picker.scope === "main" ? rules : targetRules)[picker.position]) ?? EMPTY_RULE;
  const [printImage, setPrintImage] = useState<CompressedImage | null>(null);
  const [attaching, setAttaching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const title = editing
    ? kind === "defense"
      ? "EDITAR DEFESA"
      : "EDITAR COUNTER"
    : kind === "defense"
      ? "CADASTRAR NOVA DEFESA"
      : "CADASTRAR NOVO COUNTER";

  const attachPrint = async (file: File) => {
    setError("");
    setAttaching(true);
    try {
      const image = await compressImage(file, 1280, 0.86);
      setPrintImage(image);
      const crops = await cropIcons(file, vsIconBoxes(kind));
      setCropPreviews(crops ? crops.map((c) => c.previewUrl) : ["", "", ""]);
    } catch {
      setError("Não consegui abrir esse print. Tente outra imagem ou selecione os monstros sem print de referência.");
      setPrintImage(null);
      setCropPreviews(["", "", ""]);
    } finally {
      setAttaching(false);
    }
  };

  const save = async () => {
    setError("");
    if (slots.some((s) => s === null)) {
      setError("Escolha os 3 monstros nas caixinhas (o da esquerda é o líder).");
      return;
    }
    const monsterIds = slots as number[];
    setSaving(true);
    try {
      if (editing) {
        await api.updateFormation({ id: editing.id, monsterIds, slotRules: rules, notes });
        await queryClient.invalidateQueries({ queryKey: ["state"] });
        onSaved(false);
        return;
      }
      let targets = [...selectedTargets];
      if (kind === "counter" && showNewTarget) {
        if (targetSlots.some((s) => s === null)) {
          setError("Complete os 3 monstros da nova defesa alvo ou desmarque essa opção.");
          setSaving(false);
          return;
        }
        const created = await api.createFormation({
          kind: "defense",
          monsterIds: targetSlots as number[],
          slotRules: targetRules,
          notes: "",
          targetDefenseIds: [],
          createdByPlayerId: activePlayer?.id ?? null,
        });
        if (!targets.includes(created.id)) targets.push(created.id);
      }
      if (kind === "counter" && targets.length === 0) {
        setError("Ligue o counter a pelo menos uma defesa alvo.");
        setSaving(false);
        return;
      }
      const result = await api.createFormation({
        kind,
        monsterIds,
        slotRules: rules,
        notes,
        targetDefenseIds: kind === "counter" ? targets : [],
        createdByPlayerId: activePlayer?.id ?? null,
        sourcePrint: printImage
          ? { dataBase64: printImage.dataBase64, mimeType: printImage.mimeType }
          : undefined,
      });
      await queryClient.invalidateQueries({ queryKey: ["state"] });
      onSaved(result.duplicate);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui salvar. Tente de novo.");
    } finally {
      setSaving(false);
    }
  };

  const pickerExcluded =
    picker?.scope === "main"
      ? slots.filter((s, i): s is number => s !== null && i !== picker.position)
      : targetSlots.filter((s, i): s is number => s !== null && i !== picker?.position);

  return (
    <SheetShell title={title} onClose={onClose}>
      {!editing && (
        <div className="mb-3">
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            aria-label="Anexar print de referência da formação"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void attachPrint(file);
              e.target.value = "";
            }}
          />
          {printImage ? (
            <div className="flex items-center gap-3 rounded-2xl bg-[var(--surface2)]/70 p-2">
              <img src={printImage.previewUrl} alt="Print de referência da formação" className="h-14 w-20 rounded-lg object-cover" />
              <p className="flex-1 text-xs text-[var(--dim)]">
                {kind === "counter"
                  ? "Print de referência anexado. Selecione abaixo os 3 monstros à esquerda do VS; os recortes ampliados ajudam a conferir. O print fica guardado junto da formação."
                  : "Print de referência anexado. Selecione abaixo os 3 monstros à direita do VS; os recortes ampliados ajudam a conferir. O print fica guardado junto da formação."}
              </p>
              <button
                type="button"
                aria-label="Remover print de referência"
                onClick={() => { setPrintImage(null); setCropPreviews(["", "", ""]); }}
                className="rounded-lg p-2 text-[var(--dim)]"
              >
                <X size={16} aria-hidden />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={attaching}
              className="flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--surface2)]/60 px-4 py-3 text-center disabled:opacity-60"
            >
              {attaching ? (
                <Loader2 size={18} className="animate-spin text-[var(--accent)]" aria-hidden />
              ) : (
                <Camera size={18} className="text-[var(--accent)]" aria-hidden />
              )}
              <span className="text-sm">
                <strong className="font-display">Anexar print de referência (opcional)</strong>
                <span className="block text-xs text-[var(--dim)]">
                  {kind === "counter"
                    ? "Print da tela Teste/VS: mostro ampliados os 3 monstros à esquerda do VS para você selecionar manualmente no catálogo."
                    : "Print da tela Teste/VS: mostro ampliados os 3 monstros à direita do VS para você selecionar manualmente no catálogo."}
                </span>
              </span>
            </button>
          )}
        </div>
      )}
      <p className="text-sm text-[var(--dim)]">
        Selecione manualmente os 3 monstros {kind === "counter" ? "do ataque" : "da defesa"} no
        catálogo do swgt.io — o da esquerda é o líder.
      </p>
      {cropPreviews.some(Boolean) && (
        <div className="mt-3 grid grid-cols-3 gap-2" aria-label="Recortes do print de referência">
          {cropPreviews.map((preview, position) => (
            <figure key={position} className="flex flex-col items-center gap-1">
              {preview ? (
                <img
                  src={preview}
                  alt={`Recorte do print — ${position === 0 ? "líder" : `${position + 1}º monstro`}`}
                  className="h-20 w-20 rounded-2xl object-cover"
                />
              ) : (
                <span className="h-20 w-20 rounded-2xl bg-[var(--surface2)]" />
              )}
              <figcaption className="text-[11px] font-semibold text-[var(--dim)]">
                {position === 0 ? "Líder no print" : `${position + 1}º no print`}
              </figcaption>
            </figure>
          ))}
        </div>
      )}
      <div className="grid grid-cols-3 gap-2 pt-5">
        {slots.map((monsterId, position) => (
          <SlotPickerBox
            key={position}
            monster={monsterId !== null ? monstersById.get(monsterId) ?? null : null}
            exceptIds={rules[position]?.exceptIds ?? []}
            monstersById={monstersById}
            isLeader={position === 0}
            label={
              position === 0
                ? "Escolher monstro líder (esquerda)"
                : `Escolher ${position + 1}º monstro`
            }
            onClick={() => setPicker({ scope: "main", position })}
          />
        ))}
      </div>
      {slots.map(
        (monsterId, position) =>
          monsterId === ANY_MONSTER.id && (
            <AnySlotEditor
              key={position}
              position={position}
              rule={rules[position] ?? EMPTY_RULE}
              monstersById={monstersById}
              onChange={(rule) => setRule("main", position, rule)}
              onAddExceptions={() => setPicker({ scope: "main", position, exceptions: true })}
            />
          ),
      )}
      <p className="mt-2 text-center text-xs text-[var(--dim)]">
        Confira os 3 monstros antes de salvar. Só a posição do líder (esquerda)
        importa — trocar o 2º e o 3º de lugar é a mesma formação.
      </p>

      {kind === "counter" && !editing && (
        <section className="mt-5">
          <h3 className="flex items-center gap-1.5 font-display text-lg font-bold">
            <Target size={18} className="text-[var(--accent)]" aria-hidden />
            Defesa(s) alvo
          </h3>
          <p className="text-xs text-[var(--dim)]">
            Contra quais defesas esse counter funciona? Pode marcar mais de uma.
          </p>
          {defenses.length > 0 && (
            <div className="mt-2 max-h-56 space-y-1.5 overflow-y-auto pr-1">
              {defenses.map((d) => {
                const checked = selectedTargets.includes(d.id);
                return (
                  <label
                    key={d.id}
                    className={`flex cursor-pointer items-center gap-2 rounded-xl border px-2 py-1.5 ${
                      checked
                        ? "border-[var(--accent)] bg-[var(--accent)]/10"
                        : "border-[var(--border)] bg-[var(--surface2)]/60"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      aria-label={`Defesa alvo ${monsterNames(d, monstersById, ", ")}`}
                      onChange={(e) =>
                        setSelectedTargets((prev) =>
                          e.target.checked ? [...prev, d.id] : prev.filter((x) => x !== d.id),
                        )
                      }
                      className="h-5 w-5 shrink-0 accent-[var(--accent)]"
                    />
                    <span className="flex -space-x-1.5">
                      {d.monsterIds.map((id, i) => {
                        const m = monstersById.get(id);
                        return m ? <MonsterIcon key={i} monster={m} sizeClass="h-9 w-9" /> : null;
                      })}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-display font-bold">
                      {monsterNames(d, monstersById)}
                    </span>
                  </label>
                );
              })}
            </div>
          )}
          <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm font-semibold">
            <input
              type="checkbox"
              checked={showNewTarget}
              onChange={(e) => setShowNewTarget(e.target.checked)}
              aria-label="Cadastrar uma nova defesa alvo"
              className="h-5 w-5 accent-[var(--accent)]"
            />
            Cadastrar uma nova defesa alvo agora
          </label>
          {showNewTarget && (
            <div className="mt-2 rounded-2xl border border-[var(--border)] bg-[var(--surface2)]/50 p-3">
              <p className="mb-2 text-xs text-[var(--dim)]">
                A defesa inimiga que esse counter enfrenta (líder à esquerda):
              </p>
              <div className="grid grid-cols-3 gap-2 pt-4">
                {targetSlots.map((monsterId, position) => (
                  <SlotPickerBox
                    key={position}
                    monster={monsterId !== null ? monstersById.get(monsterId) ?? null : null}
                    exceptIds={targetRules[position]?.exceptIds ?? []}
                    monstersById={monstersById}
                    isLeader={position === 0}
                    label={
                      position === 0
                        ? "Escolher líder da defesa alvo"
                        : `Escolher ${position + 1}º monstro da defesa alvo`
                    }
                    onClick={() => setPicker({ scope: "target", position })}
                  />
                ))}
              </div>
              {targetSlots.map(
                (monsterId, position) =>
                  monsterId === ANY_MONSTER.id && (
                    <AnySlotEditor
                      key={position}
                      position={position}
                      rule={targetRules[position] ?? EMPTY_RULE}
                      monstersById={monstersById}
                      onChange={(rule) => setRule("target", position, rule)}
                      onAddExceptions={() => setPicker({ scope: "target", position, exceptions: true })}
                    />
                  ),
              )}
            </div>
          )}
        </section>
      )}

      <label className="mt-5 block">
        <span className="font-display text-base font-bold">Observações (opcional)</span>
        <textarea
          aria-label="Observações da formação"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
                    rows={2}
          placeholder="Ex.: speed tune, ordem de ataque, sets de runa…"
          className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-base outline-none placeholder:text-[var(--dim)] focus:border-[var(--accent)]"
        />
      </label>

      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-[var(--danger)]/10 px-3 py-2 text-sm font-medium text-[var(--danger)]">
          {error}
        </p>
      )}

      <button
        type="button"
        onClick={() => void save()}
        disabled={saving || attaching}
        className="mt-4 flex w-full items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] py-3.5 font-display text-lg font-bold text-[var(--on-accent)] disabled:opacity-50"
      >
        {saving && <Loader2 size={18} className="animate-spin" aria-hidden />}
        {editing ? "SALVAR ALTERAÇÕES" : kind === "defense" ? "CADASTRAR DEFESA" : "CADASTRAR COUNTER"}
      </button>
      {!editing && (
        <p className="mt-2 text-center text-xs text-[var(--dim)]">
          {activePlayer
            ? `Cadastrando como ${activePlayer.name}. `
            : "Sem jogador selecionado, o cadastro fica sem autor. "}
          Depois de cadastrar, toque em “Runas” em cada monstro para anexar os
          print das suas runas e o foco dos artefatos (opcional)
          {kind === "counter"
            ? " — geral ou específico contra cada defesa alvo."
            : "."}
        </p>
      )}

      {picker && (
        <MonsterPicker
          monsters={monsters}
          key={picker.exceptions ? "exceptions" : "slot"}
          excludedIds={picker.exceptions ? [] : pickerExcluded}
          exceptions={picker.exceptions ? pickerRule.exceptIds : undefined}
          onClose={() => setPicker(null)}
          onMonsterDetail={onMonsterDetail}
          onPick={(monster) => {
            if (picker.exceptions) {
              const { exceptIds } = pickerRule;
              setRule(picker.scope, picker.position, {
                ...pickerRule,
                exceptIds: exceptIds.includes(monster.id)
                  ? exceptIds.filter((id) => id !== monster.id)
                  : [...exceptIds, monster.id],
              });
              return;
            }
            if (picker.scope === "main") {
              setSlots((prev) => prev.map((s, i) => (i === picker.position ? monster.id : s)));
            } else {
              setTargetSlots((prev) => prev.map((s, i) => (i === picker.position ? monster.id : s)));
            }
            setPicker(null);
          }}
        />
      )}
    </SheetShell>
  );
}

/** Foco dos dois artefatos de um monstro, em texto. */
function ArtifactEditor({
  formation,
  playerId,
  position,
  context,
  monsterName,
}: {
  formation: Formation;
  playerId: number;
  position: number;
  context: number | null;
  monsterName: string;
}) {
  const queryClient = useQueryClient();
  const saved = exactArtifacts(formation, playerId, position, context);
  const general = context !== null ? exactArtifacts(formation, playerId, position, null) : null;
  const [draft, setDraft] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const changed = draft.element.trim() !== saved.element || draft.type.trim() !== saved.type;

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      await api.setArtifactNote({ formationId: formation.id, playerId, contextDefenseId: context, position, ...draft });
      await queryClient.invalidateQueries({ queryKey: ["state"] });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui salvar os artefatos.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="mt-5" aria-label={`Artefatos de ${monsterName}`}>
      <h3 className="font-display text-base font-bold">Artefatos de {monsterName}</h3>
      {([
        ["element", "Artefato de elemento - foco em:", "Ex.: dano em Fogo, redução de dano de Água"],
        ["type", "Artefato de tipo - foco em:", "Ex.: dano crítico da skill 3, recuperação"],
      ] as const).map(([field, label, example]) => (
        <label key={field} className="mt-2 block text-sm font-semibold">
          {label}
          <input
            type="text"
            value={draft[field]}
            maxLength={200}
            disabled={saving}
            onChange={(e) => setDraft({ ...draft, [field]: e.target.value })}
            placeholder={general?.[field] ? `Do geral: ${general[field]}` : example}
            className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-base font-normal outline-none placeholder:text-[var(--dim)] focus:border-[var(--accent)]"
          />
        </label>
      ))}
      {error && (
        <p role="alert" className="mt-2 text-sm font-medium text-[var(--danger)]">
          {error}
        </p>
      )}
      {changed && (
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving}
          className="mt-2 flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2.5 font-display font-bold text-[var(--on-accent)] disabled:opacity-50"
        >
          {saving ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Check size={16} aria-hidden />}
          Salvar artefatos
        </button>
      )}
    </section>
  );
}

function PrintsSheet({
  formation,
  formations,
  initialPosition,
  initialContext,
  activePlayer,
  monstersById,
  onClose,
  onSwitchPlayer,
  onView,
}: {
  formation: Formation | undefined;
  formations: Formation[];
  initialPosition: number;
  initialContext: number | null;
  activePlayer: Player;
  monstersById: Map<number, Monster>;
  onClose: () => void;
  onSwitchPlayer: () => void;
  onView: (url: string, title: string) => void;
}) {
  const queryClient = useQueryClient();
  const [position, setPosition] = useState(initialPosition);
  const [context, setContext] = useState<number | null>(
    initialContext !== null &&
      formation?.kind === "counter" &&
      formation.targetIds.includes(initialContext)
      ? initialContext
      : null,
  );
  const [busySlot, setBusySlot] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [noteSaved, setNoteSaved] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const exactNote = formation
    ? exactRuneNote(formation, activePlayer.id, context)
    : "";
  const formationId = formation?.id;

  useEffect(() => {
    setNoteDraft(exactNote);
    setNoteSaved(false);
  }, [formationId, activePlayer.id, context, exactNote]);

  if (!formation) {
    return (
      <SheetShell title="RUNAS E ARTEFATOS" onClose={onClose}>
        <p className="py-8 text-center text-sm text-[var(--dim)]">Formação não encontrada.</p>
      </SheetShell>
    );
  }

  const targets = formation.targetIds
    .map((id) => formations.find((f) => f.id === id))
    .filter((f): f is Formation => Boolean(f));
  const contextTarget =
    context !== null ? targets.find((t) => t.id === context) : undefined;
  const formationNames = (f: Formation) =>
    monsterNames(f, monstersById);
  const monsterId = formation.monsterIds[position];
  const monster = monsterId !== undefined ? monstersById.get(monsterId) : undefined;
  const effective = effectivePrints(formation, activePlayer.id, context);
  const generalNote = exactRuneNote(formation, activePlayer.id, null);

  const upload = async (slot: string, file: File) => {
    setError("");
    setBusySlot(slot);
    try {
      const image = await compressImage(file, 1800, 0.84);
      await api.uploadPrint({
        formationId: formation.id,
        playerId: activePlayer.id,
        contextDefenseId: context,
        position,
        slot,
        image: { dataBase64: image.dataBase64, mimeType: image.mimeType },
      });
      await queryClient.invalidateQueries({ queryKey: ["state"] });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui enviar o print.");
    } finally {
      setBusySlot(null);
    }
  };

  const remove = async (slot: string) => {
    setError("");
    setBusySlot(slot);
    try {
      await api.deletePrint({
        formationId: formation.id,
        playerId: activePlayer.id,
        contextDefenseId: context,
        position,
        slot,
      });
      await queryClient.invalidateQueries({ queryKey: ["state"] });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui remover o print.");
    } finally {
      setBusySlot(null);
    }
  };

  const saveNote = async () => {
    setError("");
    setSavingNote(true);
    try {
      await api.setRuneNotes({
        formationId: formation.id,
        playerId: activePlayer.id,
        contextDefenseId: context,
        notes: noteDraft,
      });
      await queryClient.invalidateQueries({ queryKey: ["state"] });
      setNoteSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui salvar a anotação.");
    } finally {
      setSavingNote(false);
    }
  };

  const legacyPrints = LEGACY_PRINT_SLOTS.filter(({ slot }) => effective.has(`${position}-${slot}`));

  /** Print de um slot: ver, enviar, trocar e remover (os antigos só ver e remover). */
  const printTile = (slot: string, label: string) => {
    const legacy = slot !== RUNES_SLOT;
    const entry = effective.get(`${position}-${slot}`);
    const print = entry?.print;
    const specific = entry?.specific ?? false;
    const inherited = Boolean(print) && context !== null && !specific;
    const busy = busySlot === slot;
    const name = monster?.name ?? "monstro";
    return (
      <div key={slot} className="rounded-2xl bg-[var(--surface2)]/70 p-2">
        {!legacy && (
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            aria-label={`Enviar print das runas de ${name}`}
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void upload(slot, file);
              e.target.value = "";
            }}
          />
        )}
        {print ? (
          <button
            type="button"
            aria-label={`Ver print de ${label} de ${name}${specific ? " (específico desta defesa)" : inherited ? " (do conjunto geral)" : ""}`}
            onClick={() => onView(print.url, `${name} · ${label} · ${activePlayer.name}`)}
            className="relative block w-full"
          >
            <img
              src={print.url}
              alt={`${label} de ${name}`}
              className={`w-full rounded-xl ${legacy ? "h-28 object-cover" : "max-h-72 object-contain"}`}
            />
            {(specific || inherited) && (
              <span
                className={`absolute left-1 top-1 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                  specific ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-black/60 text-white"
                }`}
              >
                {specific ? "Específico" : "Do geral"}
              </span>
            )}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={busy}
            className="flex h-28 w-full flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-[var(--border)] text-[var(--dim)] disabled:opacity-50"
          >
            {busy ? (
              <Loader2 size={22} className="animate-spin" aria-hidden />
            ) : (
              <Upload size={22} aria-hidden />
            )}
            <span className="text-sm font-semibold">Enviar print das runas</span>
          </button>
        )}
        {legacy && <p className="mt-1.5 text-center font-display text-sm font-bold">{label}</p>}
        {print && (
          <div className="mt-1.5 flex justify-center gap-1">
            {!legacy && (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={busy}
                className="flex items-center gap-1 rounded-lg bg-[var(--bg)] px-3 py-1.5 text-xs font-bold disabled:opacity-50"
              >
                {busy && <Loader2 size={12} className="animate-spin" aria-hidden />}
                {inherited ? "Substituir só aqui" : "Trocar"}
              </button>
            )}
            {!inherited && (
              <button
                type="button"
                aria-label={
                  specific ? `Remover print específico de ${label} e voltar ao geral` : `Remover print de ${label}`
                }
                onClick={() => void remove(slot)}
                disabled={busy}
                className="rounded-lg bg-[var(--bg)] px-3 py-1.5 text-xs font-bold text-[var(--danger)] disabled:opacity-50"
              >
                Remover
              </button>
            )}
          </div>
        )}
        {specific && (
          <p className="mt-1 text-center text-[11px] text-[var(--dim)]">Remover volta ao print geral.</p>
        )}
      </div>
    );
  };

  return (
    <SheetShell title="RUNAS E ARTEFATOS" onClose={onClose}>
      <div className="flex items-center gap-2 rounded-2xl bg-[var(--surface2)]/70 px-3 py-2.5">
        <PlayerAvatar player={activePlayer} />
        <p className="min-w-0 flex-1 text-sm">
          Conjunto de <strong>{activePlayer.name}</strong>
          <span className="block text-xs text-[var(--dim)]">
            {formation.kind === "defense"
              ? "Suas runas nesta defesa. Cada jogador tem o próprio conjunto."
              : context === null
                ? "Conjunto geral do counter: vale contra todas as defesas alvo, salvo onde houver um específico."
                : `Contra ${contextTarget ? formationNames(contextTarget) : "esta defesa"}: o que você preencher aqui substitui o geral só nesta defesa; o resto usa o geral.`}
          </span>
        </p>
        <button
          type="button"
          onClick={onSwitchPlayer}
          className="shrink-0 rounded-lg px-2 py-1 text-xs font-bold text-[var(--accent-strong)]"
        >
          Trocar jogador
        </button>
      </div>

      {formation.kind === "counter" && (
        <section className="mt-4">
          <h3 className="flex items-center gap-1.5 font-display text-base font-bold">
            <Layers size={16} className="text-[var(--accent)]" aria-hidden />
            Contra qual defesa?
          </h3>
          <p className="text-xs text-[var(--dim)]">
            Os mesmos monstros podem usar runas diferentes contra defesas
            diferentes: escolha o conjunto geral ou o específico de cada alvo.
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Contexto do conjunto de runas">
            <button
              type="button"
              aria-pressed={context === null}
              aria-label="Conjunto geral, contra todas as defesas"
              onClick={() => setContext(null)}
              className={`rounded-full px-3 py-2 font-display text-sm font-bold ${
                context === null
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "bg-[var(--surface2)] text-[var(--dim)]"
              }`}
            >
              Geral (base)
            </button>
            {targets.map((target) => {
              const specific = [...formation.prints, ...formation.artifactNotes].some(
                (entry) =>
                  entry.playerId === activePlayer.id &&
                  entry.contextDefenseId === target.id,
              );
              return (
                <button
                  key={target.id}
                  type="button"
                  aria-pressed={context === target.id}
                  aria-label={`Conjunto contra ${formationNames(target)}${specific ? ", com conjunto específico" : ""}`}
                  onClick={() => setContext(target.id)}
                  className={`flex max-w-full items-center gap-1.5 rounded-full py-1 pl-1 pr-2.5 text-xs font-bold ${
                    context === target.id
                      ? "bg-[var(--accent)] text-[var(--on-accent)]"
                      : "bg-[var(--surface2)] text-[var(--dim)]"
                  }`}
                >
                  <span className="flex -space-x-1.5">
                    {target.monsterIds.map((id, i) => {
                      const m = monstersById.get(id);
                      return m ? (
                        <MonsterIcon key={i} monster={m} sizeClass="h-6 w-6 rounded-md" />
                      ) : null;
                    })}
                  </span>
                  <span className="max-w-44 truncate">{formationNames(target)}</span>
                  {specific && (
                    <span className="shrink-0 rounded-full bg-black/25 px-1.5 text-[11px]">
                      específico
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {targets.length === 0 && (
            <p className="mt-2 text-sm text-[var(--danger)]">
              Este counter ainda não tem defesa alvo — só o conjunto geral existe por enquanto.
            </p>
          )}
        </section>
      )}

      <div className="mt-4 grid grid-cols-3 gap-2" role="group" aria-label="Escolher monstro">
        {formation.monsterIds.map((id, i) => {
          const m = monstersById.get(id);
          if (!m || m.id === ANY_MONSTER.id) return null;
          const filled = hasSet(formation, activePlayer.id, i, context);
          return (
            <button
              key={i}
              type="button"
              aria-pressed={position === i}
              aria-label={`Runas e artefatos de ${m.name} (${filled ? "preenchido" : "vazio"})`}
              onClick={() => setPosition(i)}
              className={`flex flex-col items-center gap-1 rounded-2xl p-2 ${
                position === i
                  ? "bg-[var(--surface2)] shadow-[inset_0_0_0_2px_var(--accent)]"
                  : "bg-[var(--surface2)]/60 opacity-70"
              }`}
            >
              <MonsterIcon monster={m} sizeClass="h-14 w-14" />
              <span className="w-full truncate font-display font-bold leading-tight">{m.name}</span>
              <span className="text-[11px] font-semibold text-[var(--dim)]">{filled ? "✓ Preenchido" : "Vazio"}</span>
            </button>
          );
        })}
      </div>

      <h3 className="mt-5 font-display text-base font-bold">Print das runas de {monster?.name}</h3>
      <p className="text-xs text-[var(--dim)]">Um print só, com as 6 runas aparecendo.</p>
      <div className="mt-2">{printTile(RUNES_SLOT, "Runas")}</div>

      {legacyPrints.length > 0 && (
        <section className="mt-4" aria-label="Prints antigos">
          <h3 className="font-display text-base font-bold">Prints antigos</h3>
          <p className="text-xs text-[var(--dim)]">
            Enviados no formato anterior. Continuam aqui até você remover.
          </p>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {legacyPrints.map(({ slot, label }) => printTile(slot, label))}
          </div>
        </section>
      )}

      <ArtifactEditor
        key={`${formation.id}-${activePlayer.id}-${position}-${context}`}
        formation={formation}
        playerId={activePlayer.id}
        position={position}
        context={context}
        monsterName={monster?.name ?? "monstro"}
      />

      <label className="mt-5 block">
        <span className="font-display text-base font-bold">
          Anotação do conjunto {context !== null ? "específico" : "geral"} de {activePlayer.name}
        </span>
        <textarea
          aria-label={`Anotação do conjunto de runas de ${activePlayer.name}`}
          value={noteDraft}
          onChange={(e) => {
            setNoteDraft(e.target.value);
            setNoteSaved(false);
          }}
                    rows={2}
          placeholder="Ex.: Violent/Will, +180 SPD, ordem de ataque…"
          className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-base outline-none placeholder:text-[var(--dim)] focus:border-[var(--accent)]"
        />
      </label>
      {context !== null && !exactNote && generalNote && (
        <p className="mt-1 text-xs text-[var(--dim)]">
          Sem anotação específica: vale a do conjunto geral — “{generalNote}”
        </p>
      )}
      {(noteDraft.trim() !== exactNote || noteSaved) && (
        <button
          type="button"
          onClick={() => void saveNote()}
          disabled={savingNote || noteDraft.trim() === exactNote}
          className="mt-2 flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2.5 font-display font-bold text-[var(--on-accent)] disabled:opacity-50"
        >
          {savingNote ? (
            <Loader2 size={16} className="animate-spin" aria-hidden />
          ) : (
            <Check size={16} aria-hidden />
          )}
          {noteSaved && noteDraft.trim() === exactNote ? "Anotação salva" : "Salvar anotação"}
        </button>
      )}

      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-[var(--danger)]/10 px-3 py-2 text-sm font-medium text-[var(--danger)]">
          {error}
        </p>
      )}
    </SheetShell>
  );
}

function PlayersSheet({
  players,
  activePlayerId,
  legacyPrintCount,
  onSelect,
  onCreated,
  onDeleted,
  onClose,
}: {
  players: Player[];
  activePlayerId: number | null;
  legacyPrintCount: number;
  onSelect: (playerId: number) => void;
  onCreated: (playerId: number, name: string, claimedPrints: number) => void;
  onDeleted: (playerId: number, name: string) => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState("");

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["state"] });

  const create = async () => {
    if (!newName.trim()) {
      setError("Dê um nome ao jogador (o nick no jogo serve).");
      return;
    }
    setError("");
    setCreating(true);
    try {
      const result = await api.createPlayer({ name: newName });
      await refresh();
      onCreated(result.id, newName.trim(), result.claimedPrints);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui criar o jogador.");
    } finally {
      setCreating(false);
    }
  };

  const rename = async (player: Player) => {
    if (!editName.trim()) {
      setError("Dê um nome ao jogador.");
      return;
    }
    setError("");
    setBusyId(player.id);
    try {
      await api.renamePlayer({ id: player.id, name: editName });
      await refresh();
      setEditingId(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui renomear.");
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (player: Player) => {
    setError("");
    setBusyId(player.id);
    try {
      await api.deletePlayer({ id: player.id });
      await refresh();
      setConfirmDeleteId(null);
      onDeleted(player.id, player.name);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui excluir o jogador.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <SheetShell title="JOGADORES" onClose={onClose}>
      <p className="text-sm text-[var(--dim)]">
        As defesas e counters são compartilhados, mas cada jogador tem o próprio
        conjunto de runas — e, num counter, pode ter um conjunto diferente
        contra cada defesa alvo. Neste aparelho fica lembrado quem está jogando.
      </p>

      {players.length > 0 && (
        <div className="mt-4 space-y-1.5">
          {players.map((player) => {
            const isActive = player.id === activePlayerId;
            const busy = busyId === player.id;
            return (
              <div
                key={player.id}
                className={`rounded-2xl border px-3 py-2.5 ${
                  isActive
                    ? "border-[var(--accent)] bg-[var(--accent)]/10"
                    : "border-[var(--border)] bg-[var(--surface2)]/60"
                }`}
              >
                {editingId === player.id ? (
                  <div className="flex items-center gap-2">
                    <PlayerAvatar player={player} />
                    <input
                      aria-label={`Novo nome de ${player.name}`}
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                                            autoFocus
                      className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-base outline-none focus:border-[var(--accent)]"
                    />
                    <button
                      type="button"
                      aria-label="Salvar novo nome"
                      onClick={() => void rename(player)}
                      disabled={busy}
                      className="shrink-0 rounded-xl bg-[var(--accent)] px-3 py-2 font-display font-bold text-[var(--on-accent)] disabled:opacity-50"
                    >
                      Salvar
                    </button>
                    <button
                      type="button"
                      aria-label="Cancelar renomear"
                      onClick={() => setEditingId(null)}
                      className="shrink-0 rounded-xl px-2 py-2 text-[var(--dim)]"
                    >
                      <X size={17} aria-hidden />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2.5">
                    <PlayerAvatar player={player} sizeClass="h-10 w-10 text-sm" />
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-2 font-display text-lg font-bold leading-tight">
                        <span className="min-w-0 truncate">{player.name}</span>
                        {isActive && (
                          <span className="shrink-0 rounded-full bg-[var(--accent)] px-2 py-0.5 text-[11px] font-bold text-[var(--on-accent)]">
                            JOGANDO
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-[var(--dim)]">
                        {player.printCount} print{player.printCount === 1 ? "" : "s"} de runas ·{" "}
                        {player.formationCount} formaç{player.formationCount === 1 ? "ão" : "ões"} cadastrada
                        {player.formationCount === 1 ? "" : "s"}
                      </p>
                    </div>
                    {!isActive && (
                      <button
                        type="button"
                        aria-label={`Jogar como ${player.name}`}
                        onClick={() => onSelect(player.id)}
                        className="shrink-0 rounded-xl bg-[var(--accent)] px-3 py-2 font-display font-bold text-[var(--on-accent)]"
                      >
                        Usar
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={`Renomear ${player.name}`}
                      onClick={() => {
                        setEditingId(player.id);
                        setEditName(player.name);
                        setConfirmDeleteId(null);
                      }}
                      className="shrink-0 rounded-lg p-2 text-[var(--dim)]"
                    >
                      <Pencil size={16} aria-hidden />
                    </button>
                    <button
                      type="button"
                      aria-label={`Excluir ${player.name}`}
                      onClick={() =>
                        setConfirmDeleteId(confirmDeleteId === player.id ? null : player.id)
                      }
                      className="shrink-0 rounded-lg p-2 text-[var(--danger)]"
                    >
                      <Trash2 size={16} aria-hidden />
                    </button>
                  </div>
                )}
                {confirmDeleteId === player.id && (
                  <div className="mt-2.5 rounded-xl bg-[var(--danger)]/10 px-3 py-2.5">
                    <p className="text-sm">
                      Excluir <strong>{player.name}</strong>? Os {player.printCount} prints e
                      as anotações de runas dele serão apagados. As formações
                      compartilhadas ficam.
                    </p>
                    <div className="mt-2 flex gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-bold"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        onClick={() => void remove(player)}
                        disabled={busy}
                        className="rounded-lg bg-[var(--danger)] px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50"
                      >
                        {busy ? "Excluindo…" : "Excluir jogador"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <section className="mt-5">
        <h3 className="font-display text-lg font-bold">
          {players.length === 0 ? "Criar seu jogador" : "Novo jogador"}
        </h3>
        {players.length === 0 && legacyPrintCount > 0 && (
          <p className="mt-1 text-sm text-[var(--dim)]">
            Os {legacyPrintCount} prints de runas já cadastrados passam para este
            primeiro jogador.
          </p>
        )}
        <div className="mt-2 flex items-center gap-2">
          <input
            aria-label="Nome do novo jogador"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void create();
            }}
                        placeholder="Nick no jogo…"
            className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-base outline-none placeholder:text-[var(--dim)] focus:border-[var(--accent)]"
          />
          <button
            type="button"
            onClick={() => void create()}
            disabled={creating}
            className="flex shrink-0 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2.5 font-display font-bold text-[var(--on-accent)] disabled:opacity-50"
          >
            {creating ? (
              <Loader2 size={16} className="animate-spin" aria-hidden />
            ) : (
              <UserPlus size={16} aria-hidden />
            )}
            Criar
          </button>
        </div>
      </section>

      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-[var(--danger)]/10 px-3 py-2 text-sm font-medium text-[var(--danger)]">
          {error}
        </p>
      )}
    </SheetShell>
  );
}

function TargetsSheet({
  counter,
  defenses,
  monstersById,
  onClose,
  onSaved,
}: {
  counter: Formation | undefined;
  defenses: Formation[];
  monstersById: Map<number, Monster>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<number[]>(counter?.targetIds ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  if (!counter) {
    return (
      <SheetShell title="DEFESAS ALVO" onClose={onClose}>
        <p className="py-8 text-center text-sm text-[var(--dim)]">Counter não encontrado.</p>
      </SheetShell>
    );
  }

  const save = async () => {
    if (selected.length === 0) {
      setError("Um counter precisa estar ligado a pelo menos uma defesa alvo.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await api.setCounterTargets({ counterId: counter.id, targetDefenseIds: selected });
      await queryClient.invalidateQueries({ queryKey: ["state"] });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui salvar.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <SheetShell title="DEFESAS ALVO DO COUNTER" onClose={onClose}>
      <p className="text-sm text-[var(--dim)]">
        Contra quais defesas esse counter funciona? Pode marcar mais de uma — o mesmo counter serve
        para várias defesas, e cada jogador pode ter runas específicas contra
        cada uma. Desmarcar uma defesa apaga os prints específicos contra ela
        (o conjunto geral de cada jogador fica).
      </p>
      {defenses.length === 0 ? (
        <p className="py-8 text-center text-sm text-[var(--dim)]">
          Nenhuma defesa cadastrada ainda. Cadastre uma defesa primeiro.
        </p>
      ) : (
        <div className="mt-3 space-y-1.5">
          {defenses.map((d) => {
            const checked = selected.includes(d.id);
            return (
              <label
                key={d.id}
                className={`flex cursor-pointer items-center gap-2 rounded-xl border px-2 py-1.5 ${
                  checked
                    ? "border-[var(--accent)] bg-[var(--accent)]/10"
                    : "border-[var(--border)] bg-[var(--surface2)]/60"
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  aria-label={`Defesa alvo ${monsterNames(d, monstersById, ", ")}`}
                  onChange={(e) =>
                    setSelected((prev) =>
                      e.target.checked ? [...prev, d.id] : prev.filter((x) => x !== d.id),
                    )
                  }
                  className="h-5 w-5 shrink-0 accent-[var(--accent)]"
                />
                <span className="flex -space-x-1.5">
                  {d.monsterIds.map((id, i) => {
                    const m = monstersById.get(id);
                    return m ? <MonsterIcon key={i} monster={m} sizeClass="h-10 w-10" /> : null;
                  })}
                </span>
                <span className="min-w-0 flex-1 truncate font-display text-lg font-bold">
                  {monsterNames(d, monstersById)}
                </span>
                {(() => {
                  const specific = counter.prints.filter(
                    (pr) => pr.contextDefenseId === d.id,
                  ).length;
                  return specific > 0 ? (
                    <span className="shrink-0 rounded-full bg-[var(--accent)]/20 px-2 py-0.5 text-[11px] font-bold text-[var(--accent-strong)]">
                      {specific} prints específicos
                    </span>
                  ) : null;
                })()}
              </label>
            );
          })}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-[var(--danger)]/10 px-3 py-2 text-sm font-medium text-[var(--danger)]">
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={() => void save()}
        disabled={saving}
        className="mt-4 flex w-full items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] py-3.5 font-display text-lg font-bold text-[var(--on-accent)] disabled:opacity-50"
      >
        {saving && <Loader2 size={18} className="animate-spin" aria-hidden />}
        SALVAR DEFESAS ALVO
      </button>
    </SheetShell>
  );
}

/** "1.9*{ATK} x2" → "1.9 × ATK (x2)" */
function formatMultiplier(formula: string): string {
  return formula
    .replace(/[{}]/g, "")
    .replace(/\s*\*\s*/g, " × ")
    .replace(/ (x\d+)$/, " ($1)");
}

function MonsterDetail({ monster, onClose }: { monster: Monster; onClose: () => void }) {
  const detail = useQuery({
    queryKey: ["monster-detail", monster.id],
    queryFn: () => api.getMonsterDetail({ com2usId: monster.id }),
    staleTime: Infinity,
  });
  const el = elementInfo(monster.element);
  const leaderSkill = detail.data?.leaderSkill ?? monster.leaderSkill;

  return (
    <SheetShell title={monster.name.toUpperCase()} onClose={onClose} zIndex={60}>
      <div className="flex items-center gap-3">
        <MonsterIcon monster={monster} sizeClass="h-20 w-20" />
        <div className="min-w-0">
          <p className="font-display text-2xl font-bold leading-tight">{monster.name}</p>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
            <span className="font-bold" style={{ color: el.color }}>
              {el.label}
            </span>
            {monster.family && <span className="text-[var(--dim)]">{monster.family}</span>}
            {monster.archetype && (
              <span className="text-[var(--dim)]">
                {ARCHETYPE_PT[monster.archetype] ?? monster.archetype}
              </span>
            )}
            <Stars count={monster.stars} />
          </p>
        </div>
      </div>

      <section className="mt-4 rounded-2xl border border-[var(--accent)]/50 bg-[var(--accent)]/10 p-3">
        <h3 className="flex items-center gap-1.5 font-display text-base font-bold">
          <Crown size={16} className="text-[var(--accent)]" aria-hidden />
          Habilidade de líder
        </h3>
        <div className="mt-1.5 flex items-start gap-2">
          {detail.data?.leaderIconUrl && (
            <img
              src={detail.data.leaderIconUrl}
              alt=""
              className="h-10 w-10 shrink-0 rounded-lg object-cover"
            />
          )}
          <p className="text-sm">
            {leaderSkill ?? "Este monstro não tem habilidade de líder."}
          </p>
        </div>
      </section>

      <section className="mt-4">
        <h3 className="font-display text-base font-bold">Habilidades</h3>
        {detail.isPending && (
          <p className="mt-2 flex items-center gap-2 text-sm text-[var(--dim)]">
            <Loader2 size={16} className="animate-spin" aria-hidden />
            Buscando habilidades no swgt.io…
          </p>
        )}
        {detail.error && (
          <div className="mt-2">
            <p className="text-sm text-[var(--danger)]">
              Não consegui buscar as habilidades agora.
            </p>
            <button
              type="button"
              onClick={() => void detail.refetch()}
              className="mt-2 rounded-xl bg-[var(--accent)] px-4 py-2 font-display font-bold text-[var(--on-accent)]"
            >
              Tentar de novo
            </button>
          </div>
        )}
        {detail.data && detail.data.skills.length === 0 && (
          <p className="mt-2 text-sm text-[var(--dim)]">
            Habilidades detalhadas não estão no catálogo local.{" "}
            <a
              href={`https://swgt.io/monsterSearch/?com2usID=${monster.id}`}
              target="_blank"
              rel="noreferrer"
              className="font-bold text-[var(--accent-strong)] underline"
            >
              Ver no swgt.io
            </a>
          </p>
        )}
        <div className="mt-2 space-y-2">
          {detail.data?.skills.map((skill, i) => (
            <div key={i} className="flex items-start gap-3 rounded-2xl bg-[var(--surface2)]/70 p-3">
              {skill.iconUrl ? (
                <img
                  src={skill.iconUrl}
                  alt=""
                  className="h-12 w-12 shrink-0 rounded-xl object-cover"
                />
              ) : (
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[var(--bg)] font-display font-bold text-[var(--dim)]">
                  S{i + 1}
                </span>
              )}
              <div className="min-w-0">
                <p className="font-display text-base font-bold leading-tight">{skill.name}</p>
                <p className="mt-0.5 whitespace-pre-wrap text-sm text-[var(--dim)]">
                  {skill.description}
                </p>
                {skill.multiplier && (
                  <p className="mt-2 text-xs text-[var(--dim)]">
                    <span className="font-bold text-[var(--text)]">Multiplicador:</span>{" "}
                    {formatMultiplier(skill.multiplier)}
                  </p>
                )}
                {skill.scalesWith && (
                  <p className="mt-0.5 text-xs text-[var(--dim)]">
                    <span className="font-bold text-[var(--text)]">Escala com:</span>{" "}
                    {skill.scalesWith}
                  </p>
                )}
                {skill.multiplierNote && (
                  <p className="mt-0.5 text-xs italic text-[var(--dim)]">{skill.multiplierNote}</p>
                )}
                {skill.levelUps && skill.levelUps.length > 0 && (
                  <div className="mt-2 text-xs">
                    <p className="font-bold">Nível máximo: {skill.levelUps.length + 1}</p>
                    <ul className="mt-0.5 text-[var(--dim)]">
                      {skill.levelUps.map((gain, level) => (
                        <li key={level}>
                          <span className="font-semibold">Nv. {level + 2}</span> {gain}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
        <p className="mt-3 text-right text-[11px] text-[var(--dim)]">
          Dados e miniaturas: swgt.io
        </p>
      </section>
    </SheetShell>
  );
}
