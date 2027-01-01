import * as mc from "@minecraft/server"
import { ActionFormData, ModalFormData } from "@minecraft/server-ui"
import {roundCeil} from "./modes.js"
import { CHAKRA } from "./ninja/config.js"
import { isIntangible } from "./ninja/intangible.js"
import { activeForm } from "./ninja/playerData.js"

// Ids de quem não recupera chakra agachado agora: preso pelo dragão ou dentro do domo do Mokuton (jutsus/elements/wood.js)
export const rechargeBlocked = new Set()


// O mesmo, mas por um tempo: id -> tick em que volta a recuperar (bastões negros, em jutsus/sixPaths.js)
const blockedUntil = new Map()
export const blockRecharge = (player, ticks) => blockedUntil.set(player.id, Math.max(blockedUntil.get(player.id) ?? 0, mc.system.currentTick + ticks))
export const freeRecharge = player => blockedUntil.delete(player.id)
export const rechargeWait = player => Math.max(0, (blockedUntil.get(player.id) ?? 0) - mc.system.currentTick)
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => blockedUntil.delete(playerId))

console.warn("chakra.js loaded successfully")


initialize()

export function updateChakra(player, value) {
    player.setProperty("fox:chakra", value)
}

function repeat() {
    const players = mc.world.getAllPlayers()
    for (const player of players) {
        //modos--------------------------------------------//
        const mode = player.getProperty('fox:modes')
        // o susanoo perfeito gasta o dele em ninja/perfectSusanoo.js
        const drain = mode === "susanoop" ? 0 : activeForm(player)?.chakraPerSecond
        if (drain > 0) chakraDownRate(player, drain / 20)
    }
    for (const player of players) {
        let maxChakra = player.getProperty("fox:chakra_max")
        let chakra = player.getProperty("fox:chakra")
        // no susanoo perfeito, agachar serve para descer voando; e a intangibilidade gasta, não recupera
        if (chakra < maxChakra && player.isSneaking && !isIntangible(player) && !rechargeBlocked.has(player.id) && !rechargeWait(player) && player.getProperty("fox:modes") !== "susanoop") {
            player.setProperty("fox:chakra", chakra + maxChakra * CHAKRA.recovery / 2000)
        } else if (chakra > maxChakra) {
            player.setProperty("fox:chakra", maxChakra)
        }
    }
}



// A propriedade só muda no tick seguinte: sem isto, dois gastos seguidos contariam como um
const spentNow = new Map() // id do jogador -> { tick, shown, left }: shown é o que a propriedade ainda mostra
export function chakraLeft(player) {
    const chakra = player.getProperty("fox:chakra"), spent = spentNow.get(player.id)
    return spent && mc.system.currentTick - spent.tick <= 1 && spent.shown === chakra ? spent.left : chakra
}
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => spentNow.delete(playerId))

export function chakraDownRate(player, value) {

    if (chakraLeft(player) > 0) {
        let i = chakraLeft(player)


        if (i <= value) {
            i -= i
        } else {
            i -= value
        }
        spentNow.set(player.id, { tick: mc.system.currentTick, shown: player.getProperty("fox:chakra"), left: i })

        player.setProperty("fox:chakra", i)
    }
    else {
        player.triggerEvent("fox:normal")
        player.setProperty("fox:modes", 'none')
    }

}



function initialize() {
    mc.system.runInterval(() => {
        repeat()
    })
}

