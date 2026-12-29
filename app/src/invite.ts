// Link de convite: abre o app já conectado com um token compartilhado da
// guilda. O token vai no fragmento (#), que o navegador não envia ao servidor.
// O link leva só o token: dono/repositório vêm do padrão do app, então um link
// malicioso não consegue apontar o app para outros dados.
import { defaultSettings, loadSettings, saveSettings } from "./api";

const HASH_PREFIX = "#convite=";
// Só fine-grained: um token clássico daria acesso à conta toda.
const FINE_GRAINED = /^github_pat_[A-Za-z0-9_]+$/;

export function isInviteToken(token: string): boolean {
  return FINE_GRAINED.test(token);
}

export function inviteLink(token: string): string {
  return `${location.origin}${import.meta.env.BASE_URL}${HASH_PREFIX}${token}`;
}

/** Aplica o convite do endereço, se houver. Devolve true se mudou as configurações. */
export function applyInvite(): boolean {
  if (!location.hash.startsWith(HASH_PREFIX)) return false;
  const token = location.hash.slice(HASH_PREFIX.length).trim();
  // Tira o token da barra de endereço antes de qualquer outra coisa.
  history.replaceState(null, "", location.pathname + location.search);
  if (!isInviteToken(token)) {
    alert("Este link de convite está incompleto ou inválido. Peça um link novo.");
    return false;
  }
  const current = loadSettings();
  if (current.token === token) return false;
  if (
    current.token &&
    !confirm("Este navegador já está conectado com outro token. Trocar pelo do convite?")
  ) {
    return false;
  }
  saveSettings({ ...defaultSettings(), token });
  return true;
}
