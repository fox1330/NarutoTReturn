// Textos traduzidos: cada jogador lê no idioma do jogo dele. As frases ficam em texts/<idioma>.lang do resource pack,
// com o nome fox.<key>; cada %s da frase recebe um dos args, na ordem.

const toRaw = part => typeof part === "object" ? part : { text: String(part) }

/** Uma frase traduzida. args: textos, números ou outras frases */
export function t(key, ...args) {
    if (!args.length) return { translate: `fox.${key}` }
    return { translate: `fox.${key}`, with: args.some(arg => typeof arg === "object") ? { rawtext: args.map(toRaw) } : args.map(String) }
}

/** Junta cores, números e frases traduzidas numa mensagem só: msg("§c", t("damage"), " +5%") */
export const msg = (...parts) => ({ rawtext: parts.flatMap(part => part?.rawtext ?? [toRaw(part)]) })

/** O que prepare devolve quando o jutsu não pode ser usado (jutsus/elements/base.js) */
export const fail = (key, ...args) => ({ error: t(`error.${key}`, ...args) })
