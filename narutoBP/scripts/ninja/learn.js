import * as mc from "@minecraft/server"
import { ELEMENTS } from "./config.js"
import { updateJutsus } from "./hotbar.js"
import { chooseNew } from "./jutsuChoice.js"
import { drawJutsu, forgetJutsus, isAwakened, jutsusOf, knows, markLearned, masteryNeeded, masteryOf, nextJutsu, priceOf, setMastery } from "./mastery.js"
import { elementOf, isBorn } from "./playerData.js"
import { spendPoints } from "./points.js"
import { msg, t } from "./text.js"

// Aprender jutsus: o sorteado ao despertar um elemento e os comprados no pergaminho (jutsuScreen.js)
function learn(player, jutsu) {
    markLearned(player, [jutsu])
    chooseNew(player, jutsu)
    updateJutsus(player)
}
export function announceLearned(player, jutsu) {
    player.sendMessage(msg("§a", t("jutsu_learned", jutsu.name)))
    player.playSound("random.levelup", { pitch: 1.1 })
}

/** Dá um jutsu básico do elemento a quem ainda não tem nenhum dele, sem avisar, e o devolve. undefined = o elemento já estava despertado */
export function awakenElement(player, element) {
    if (isAwakened(player, element)) return undefined
    const jutsu = drawJutsu(element)
    learn(player, jutsu)
    return jutsu
}

/** O que falta para aprender: "order", "mastery", "points" ou undefined se já dá */
export function missingFor(player, jutsu, points) {
    if (masteryOf(player, jutsu.element) < masteryNeeded(player, jutsu)) return "mastery"
    if (nextJutsu(player, jutsu.element) !== jutsu) return "order"
    return points < priceOf(jutsu) ? "points" : undefined
}

/** Só depois de missingFor dizer que dá */
export function buyJutsu(player, jutsu) {
    if (!spendPoints(player, priceOf(jutsu))) return false
    learn(player, jutsu)
    announceLearned(player, jutsu)
    return true
}

// O primeiro jutsu de quem nasceu, de quem trocou de elemento e de quem já jogava antes de existir maestria
mc.system.runInterval(() => {
    for (const player of mc.world.getAllPlayers()) {
        const element = elementOf(player)
        const jutsu = element && isBorn(player) && awakenElement(player, element.id)
        if (jutsu) announceLearned(player, jutsu)
    }
}, 20)

// Para testar: /function jutsus_max, /function jutsus_zero, /scriptevent fox:despertar agua e /scriptevent fox:maestria 50 (ou 50 agua)
mc.system.afterEvents.scriptEventReceive.subscribe(({ id, message, sourceEntity: player }) => {
    if (!(player instanceof mc.Player)) return
    const element = elementOf(player)?.id
    if (!element) return
    if (id === "fox:jutsus_max") {
        for (const { id: each } of ELEMENTS) {
            if (each !== element && !isAwakened(player, each)) continue
            const missing = jutsusOf(each).filter(jutsu => !knows(player, jutsu))
            markLearned(player, missing)
            for (const jutsu of missing) chooseNew(player, jutsu)
            setMastery(player, each, 100)
        }
        player.sendMessage(msg("§a", t("jutsus_max")))
    } else if (id === "fox:jutsus_zero") {
        forgetJutsus(player)
        player.sendMessage(msg("§e", t("jutsus_zero")))
    } else if (id === "fox:despertar") {
        const jutsu = ELEMENTS.some(option => option.id === message.trim()) && awakenElement(player, message.trim())
        if (jutsu) announceLearned(player, jutsu)
    } else if (id === "fox:maestria") {
        const [percent, other = element] = message.trim().split(/\s+/)
        if (!percent || !Number.isFinite(Number(percent)) || other !== element && !isAwakened(player, other)) return
        setMastery(player, other, Number(percent))
        player.sendMessage(msg("§b", t(`element.${other}`), `: ${masteryOf(player, other)}/100`))
    } else return
    updateJutsus(player)
})
