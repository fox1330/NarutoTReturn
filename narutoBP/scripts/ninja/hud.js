import * as mc from "@minecraft/server"
import { clanOf, elementOf } from "./playerData.js"
import { pointsOf } from "./points.js"

// Painel do canto superior esquerdo. Os dados viajam em um título que ui/hud_screen.json esconde,
// em campos de tamanho fixo, que ui/fox_hud.json recorta pela posição:
// "fox:hud:" | barra de vida (3) | barra de chakra (3) | clã (1) | elemento (1)
//            | texto da vida (16) | texto do chakra (16) | pontos (8) | cabo de guerra (3) | nome
// Nenhum campo pode começar com número: a interface o trataria como número e estragaria o texto. Por isso os ": ".
// O cabo de guerra das correntes (boss/chainSealing.js) é uma barra no meio da tela; "n00" a esconde.
// As palavras "Vida", "Chakra" e "Pts" ficam na interface, que as traduz.
const PREFIX = "fox:hud:"
const STEPS = 50   // desenhos de cada barra: hud_vida_v00 a hud_vida_v50
const RESEND = 40  // repete antes de o título expirar
const CLAN = { uchiha: "h", uzumaki: "z" }
const ELEMENT = { vento: "v", fogo: "f", terra: "t", agua: "a", raio: "r", madeira: "m" }

const struggles = new Map() // id do jogador -> quanto da barra das correntes está cheia (0 a 1)
/** Mostra a barra das correntes. Sem part, ela some */
export function showChainBar(player, part) {
    if (part === undefined) struggles.delete(player.id)
    else struggles.set(player.id, part)
}

const sent = new Map() // id do jogador -> { texto, tick, freeAt }

// A plaquinha só tem lugar para uns 4 caracteres: 950, 1.2k, 12k
const short = points => points < 1000 ? points : points < 10000 ? `${Math.floor(points / 100) / 10}k` : points < 1000000 ? `${Math.floor(points / 1000)}k` : `${Math.floor(points / 1000000)}M`

const field = (text, size) => `: ${text}`.padEnd(size).slice(0, size)

function bar(value, maxValue) {
    const full = Math.max(0, Math.min(1, value / (maxValue || 1)))
    // só fica vazia em zero, e só fica cheia no máximo
    const step = full === 0 ? 0 : full === 1 ? STEPS : Math.max(1, Math.min(STEPS - 1, Math.round(full * STEPS)))
    return `v${String(step).padStart(2, "0")}`
}

function buildText(player) {
    const healthComponent = player.getComponent("minecraft:health")
    const health = Math.max(0, healthComponent?.currentValue ?? 0), maxHealthOf = healthComponent?.effectiveMax ?? 20
    const maxChakraOf = player.getProperty("fox:chakra_max")
    const chakra = Math.min(player.getProperty("fox:chakra"), maxChakraOf)
    return PREFIX + bar(health, maxHealthOf) + bar(chakra, maxChakraOf)
        + (CLAN[clanOf(player)?.id] ?? "n") + (ELEMENT[elementOf(player)?.id] ?? "n")
        + field(`${Math.ceil(health)}/${Math.round(maxHealthOf)}`, 16)
        + field(`${Math.floor(chakra)}/${Math.round(maxChakraOf)}`, 16)
        + field(short(pointsOf(player)), 8) + (struggles.has(player.id) ? bar(struggles.get(player.id), 1) : "n00") + player.name
}

mc.system.runInterval(() => {
    const now = mc.system.currentTick
    for (const player of mc.world.getAllPlayers()) {
        const latest = sent.get(player.id)
        if (latest && now < latest.freeAt) continue
        const text = buildText(player)
        if (latest && latest.text === text && now - latest.tick < RESEND) continue
        player.onScreenDisplay.setTitle(text, { fadeInDuration: 0, stayDuration: RESEND * 3, fadeOutDuration: 0 })
        sent.set(player.id, { text, tick: now, freeAt: 0 })
    }
}, 2)

// Para mostrar um título de verdade, use esta função: o painel some até ele terminar
export function showTitle(player, titleText, options) {
    const lifetime = options.fadeInDuration + options.stayDuration + options.fadeOutDuration
    sent.set(player.id, { text: "", tick: 0, freeAt: mc.system.currentTick + lifetime })
    player.onScreenDisplay.setTitle(titleText, options)
}

mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    sent.delete(playerId)
    struggles.delete(playerId)
})
