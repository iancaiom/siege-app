import { useState } from "react";
import { Check, Loader2, X } from "lucide-react";
import { InviteSection } from "./InviteSection";
import { api, loadSettings, saveSettings, type Settings } from "./api";

export function SettingsSheet({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => void;
}) {
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const [status, setStatus] = useState("");
  const [testing, setTesting] = useState(false);

  const field = (
    label: string,
    key: keyof Settings,
    props: { type?: string; placeholder?: string; autoComplete?: string } = {},
  ) => (
    <label className="block">
      <span className="text-sm font-bold">{label}</span>
      <input
        type={props.type ?? "text"}
        value={settings[key]}
        placeholder={props.placeholder}
        autoComplete={props.autoComplete ?? "off"}
        onChange={(e) => setSettings({ ...settings, [key]: e.target.value.trim() })}
        className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2.5 text-base outline-none focus:border-[var(--accent)]"
      />
    </label>
  );

  const save = async () => {
    saveSettings(settings);
    setTesting(true);
    setStatus("");
    try {
      setStatus(await api.testConnection(settings));
      onSaved();
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Não consegui testar a conexão.");
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 sm:items-center">
      <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-[var(--surface)] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-[var(--text)] shadow-xl sm:rounded-3xl">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-xl font-bold">CONFIGURAÇÕES · GITHUB</h2>
          <button
            type="button"
            aria-label="Fechar configurações"
            onClick={onClose}
            className="rounded-lg p-2 text-[var(--dim)]"
          >
            <X size={20} aria-hidden />
          </button>
        </div>

        <p className="mt-2 text-sm text-[var(--dim)]">
          Os dados do app ficam no arquivo <code>data/db.json</code> do seu
          repositório, e os prints em <code>data/prints/</code>. Para ler um
          repositório privado e para salvar qualquer coisa, cole um token
          pessoal do GitHub. Ele fica <strong>só neste navegador</strong>{" "}
          (localStorage) e nunca é enviado para outro lugar além da API do
          GitHub.
        </p>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-[var(--dim)]">
          <li>
            No GitHub: Settings → Developer settings → Personal access tokens
            → Fine-grained tokens → Generate new token.
          </li>
          <li>
            Em “Resource owner”, escolha o dono do repositório dos dados,
            informado abaixo (não a sua conta pessoal).
          </li>
          <li>
            Em “Repository access”, escolha <em>Only select repositories</em>{" "}
            e selecione só o repositório dos dados, informado abaixo.
          </li>
          <li>
            Em “Permissions → Repository permissions”, dê{" "}
            <strong>Contents: Read and write</strong>. Nada além disso.
          </li>
          <li>Gere, copie e cole abaixo.</li>
        </ol>

        <div className="mt-4 space-y-3">
          {field("Dono do repositório", "owner")}
          {field("Repositório", "repo")}
          {field("Branch", "branch")}
          {field("Token pessoal (fine-grained)", "token", {
            type: "password",
            placeholder: "github_pat_…",
            autoComplete: "off",
          })}
        </div>

        {status && (
          <p role="status" className="mt-4 rounded-xl bg-[var(--surface2)] px-3 py-2.5 text-sm">
            {status}
          </p>
        )}

        <button
          type="button"
          onClick={() => void save()}
          disabled={testing}
          className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] py-3.5 font-display text-lg font-bold text-[var(--on-accent)] disabled:opacity-50"
        >
          {testing ? (
            <Loader2 size={18} className="animate-spin" aria-hidden />
          ) : (
            <Check size={18} aria-hidden />
          )}
          SALVAR E TESTAR CONEXÃO
        </button>

        <InviteSection />
      </div>
    </div>
  );
}
