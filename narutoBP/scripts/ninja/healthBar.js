import * as mc from "@minecraft/server"
import { isHidden } from "./intangible.js"
import { tune } from "./loadBalance.js"

// Barra de vida em cima dos jogadores, embaixo do nome. O próprio jogador não vê a sua: o jogo só mostra a dos outros.
// Cada quadradinho é um caractere desenhado em font/glyph_E2.png do resource pack:
// uma linha por cor (verde, amarelo, vermelho), com cheio, metade e vazio.
const BAR = { visible: 1 }
tune(["general"], { health_bar_above_players: [BAR, "visible", { max: 1, integer: true }] }) // 0 tira a barra
const SQUARES = 10
const glyph = (row, column) => String.fromCharCode(0xE200 + row * 16 + column)

function healthText(player) {
    const { currentValue, effectiveMax } = player.getComponent("minecraft:health")
    const health = Math.max(0, currentValue), ratio = Math.min(1, health / (effectiveMax || 1))
    // só fica vazia em zero, e só fica cheia no máximo
    const halves = ratio === 0 ? 0 : ratio === 1 ? SQUARES * 2 : Math.max(1, Math.min(SQUARES * 2 - 1, Math.round(ratio * SQUARES * 2)))
    const row = ratio > 0.5 ? 0 : ratio > 0.25 ? 1 : 2, full = halves >> 1, half = halves % 2
    return `§r${glyph(row, 0).repeat(full)}${glyph(row, 1).repeat(half)}${glyph(row, 2).repeat(SQUARES - full - half)} §f${Math.ceil(health)}/${Math.round(effectiveMax)}`
}

mc.system.runInterval(() => {
    for (const player of mc.world.getAllPlayers()) {
        const text = isHidden(player) ? "" : BAR.visible ? `${player.name}\n${healthText(player)}` : player.name
        if (player.nameTag !== text) player.nameTag = text
    }
}, 4)
