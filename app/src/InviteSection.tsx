import { useState } from "react";
import { Copy, Loader2 } from "lucide-react";
import { api, defaultSettings } from "./api";
import { inviteLink, isInviteToken } from "./invite";

export function InviteSection() {
  const [token, setToken] = useState("");
  const [link, setLink] = useState("");
  const [status, setStatus] = useState("");
  const [testing, setTesting] = useState(false);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("Link copiado! Mande só em grupo fechado.");
    } catch {
      setStatus("Link pronto. Selecione e copie o texto acima.");
    }
  };

  const create = async () => {
    setLink("");
    if (!isInviteToken(token)) {
      setStatus("Cole um token fine-grained (começa com github_pat_).");
      return;
    }
    setTesting(true);
    setStatus("");
    try {
      await api.testConnection({ ...defaultSettings(), token });
      const url = inviteLink(token);
      setLink(url);
      await copy(url);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Não consegui testar esse token.");
    } finally {
      setTesting(false);
    }
  };

  return (
    <details className="mt-5 rounded-2xl border border-[var(--border)] p-4">
      <summary className="cursor-pointer font-display text-base font-bold">
        Convidar jogadores por link
      </summary>
      <p className="mt-2 text-sm text-[var(--dim)]">
        Crie no GitHub um token <strong>separado do seu</strong>, só para a guilda, limitado ao
        repositório dos dados. Quem abrir o link entra já conectado, sem conta no GitHub.{" "}
        <strong>Quem tiver o link pode usar tudo o que o token permite</strong>; para cancelar,
        apague o token no GitHub.
      </p>
      <label className="mt-3 block">
        <span className="text-sm font-bold">Token da guilda</span>
        <input
          type="password"
          value={token}
          placeholder="github_pat_…"
          autoComplete="off"
          onChange={(e) => setToken(e.target.value.trim())}
          className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2.5 text-base outline-none focus:border-[var(--accent)]"
        />
      </label>
      {link && (
        <input
          readOnly
          aria-label="Link de convite"
          value={link}
          onFocus={(e) => e.target.select()}
          className="mt-3 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2.5 text-sm"
        />
      )}
      {status && (
        <p role="status" className="mt-3 text-sm">
          {status}
        </p>
      )}
      <button
        type="button"
        onClick={() => void create()}
        disabled={testing}
        className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--accent)] py-2.5 font-display font-bold disabled:opacity-50"
      >
        {testing ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Copy size={16} aria-hidden />}
        CRIAR E COPIAR LINK
      </button>
    </details>
  );
}
