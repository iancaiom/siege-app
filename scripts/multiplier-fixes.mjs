// Correções manuais de fórmulas do swgt.io que não batem com a descrição da
// própria habilidade. Só valem enquanto o site ainda trouxer a fórmula em
// `site`; se ele mudar, a sincronização avisa e usa o valor novo.
// - multiplier/scalesWith: substituem o valor do site (fórmula errada).
// - note: aviso mostrado no app (fórmula incompleta; sem inventar números).
export const MULTIPLIER_FIXES = [
  {
    skill: "Arsenal of Sacrifice", // Lamiella, Velaska
    site: "1.2*{ATK}",
    multiplier: "0.9*{MAX HP}",
    scalesWith: "MAX HP",
    note: "Dano total com o Arsenal cheio, dividido entre os inimigos. Valor da descrição da habilidade (o swgt.io lista 1.2 × ATK).",
  },
  { skill: "Devil's Bargain", site: "3.4*{ATK}", note: "A fórmula não inclui o dano proporcional ao HP absorvido dos aliados." },
  { skill: "Sword of Destruction", site: "3.7*{ATK}", note: "A fórmula não inclui o dano proporcional ao HP retirado do inimigo com mais HP." },
  { skill: "Sand Ambush", site: "3.8*{ATK} x3", note: "A fórmula não inclui o dano dos 2 ataques extras, proporcional ao HP máximo do inimigo." },
  { skill: "Time of Destruction", site: "4.0*{ATK}", note: "A fórmula não inclui o ataque seguinte, com dano proporcional ao HP destruído." },
  { skill: "Mandrake", site: "4.0*{ATK}", note: "A fórmula não inclui o dano extra de 15% do HP máximo do inimigo (ver condições na descrição)." },
  { skill: "Divine Slash Ultimate Passive", site: "5.2*{ATK}", note: "A fórmula não inclui o dano extra de 30% do HP máximo do alvo (10% em chefes) quando ele está abaixo de 30% de HP." },
  { skill: "Shining Butterfly", site: "1.1*{ATK} x4", note: "A fórmula não inclui o dano extra de 25% do HP máximo do alvo (10% em chefes) quando ele tem efeito nocivo." },
  { skill: "Dimension Slash・Havoc", site: "2.1*{ATK} x3", note: "A fórmula não inclui o dano fixo de 5% do HP máximo do alvo por Dano Contínuo (exceto chefes)." },
  { skill: "Turning Slash (Passive)", site: "1.3*{ATK}", note: "O dano aumenta conforme o HP do alvo diminui; a fórmula não mostra isso." },
  { skill: "Spear of Thunder", site: "1.4*{ATK} x3", note: "O dano aumenta conforme a diferença de Velocidade de Ataque; a fórmula não mostra isso." },
  { skill: "Summary Justice", site: "3.6*{ATK}", note: "Contra inimigos mais lentos, o dano aumenta conforme a sua Velocidade de Ataque; a fórmula não mostra isso." },
  { skill: "Cosmic Breath", site: "5.0*{ATK}", note: "O dano aumenta em até 100% quando a Defesa do inimigo é menor que o seu Ataque; a fórmula não mostra isso." },
  { skill: "Bead Explosion", site: "3.8*{ATK}", note: "O dano aumenta quanto mais o seu Ataque supera a Defesa do inimigo; a fórmula não mostra isso." },
  { skill: "Necromancy: Commander", site: "0.2*{MAX HP}", note: "O dano também depende da Barra de Ataque absorvida; a fórmula não mostra isso." },
];

/** Aplica as correções nos monstros recém-lidos do site; devolve avisos. */
export function applyMultiplierFixes(monsters) {
  const used = new Set();
  for (const monster of monsters) {
    for (const skill of monster.skills) {
      const fix = MULTIPLIER_FIXES.find((f) => f.skill === skill.name && f.site === skill.multiplier);
      if (!fix) continue;
      used.add(fix);
      if (fix.multiplier) skill.multiplier = fix.multiplier;
      if (fix.scalesWith) skill.scalesWith = fix.scalesWith;
      skill.multiplierNote = fix.note;
    }
  }
  return MULTIPLIER_FIXES.filter((f) => !used.has(f)).map(
    (f) => `Correção sem uso (o swgt.io mudou?): ${f.skill} ${f.site}`,
  );
}
