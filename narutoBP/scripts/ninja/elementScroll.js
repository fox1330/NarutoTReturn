import * as mc from "@minecraft/server"
import { effect, sound, up } from "../jutsus/elements/base.js"
import { ELEMENTS } from "./config.js"
import { showTitle } from "./hud.js"
import { announceLearned, awakenElement } from "./learn.js"
import { tune } from "./loadBalance.js"
import { isAwakened } from "./mastery.js"
import { elementOf, isBorn } from "./playerData.js"
import { onDefeat } from "./points.js"
import { isCasting, makeSeals } from "./seals.js"
import { msg, t } from "./text.js"

// Pergaminhos de elemento (items/pergaminhos): usar um tem uma chance pequena de despertar o elemento dele.
// É pura sorte: errar não aumenta a próxima chance, e o pergaminho some. Madeira não tem: só nascendo com ela.
const SCROLLS = { chance: 5 }
export const scrollChance = () => SCROLLS.chance
const COLORS = {
    vento: { red: 0.45, green: 1, blue: 0.6 }, fogo: { red: 1, green: 0.4, blue: 0.1 }, terra: { red: 0.85, green: 0.55, blue: 0.25 },
    agua: { red: 0.2, green: 0.55, blue: 1 }, raio: { red: 0.6, green: 0.85, blue: 1 },
}
export const SCROLL_ELEMENTS = Object.keys(COLORS)
const PREFIX = "fox:pergaminho_"
export const colorOf = element => ELEMENTS.find(({ id }) => id === element).color
export const randomElement = () => SCROLL_ELEMENTS[Math.floor(Math.random() * SCROLL_ELEMENTS.length)]

export function giveScroll(player, element, amount = 1) {
    const leftover = player.getComponent("minecraft:inventory").container.addItem(new mc.ItemStack(PREFIX + element, amount))
    if (leftover) player.dimension.spawnItem(leftover, player.location)
}

//-----------------USAR------------------------//
const SUSPENSE = 40 // ticks entre abrir o pergaminho e saber o resultado
const reading = new Set() // ids dos jogadores com um pergaminho aberto

function takeOne(player, typeId) {
    const backpack = player.getComponent("minecraft:inventory").container, slot = player.selectedSlotIndex, item = backpack.getItem(slot)
    if (item?.typeId !== typeId) return false
    if (item.amount > 1) {
        item.amount--
        backpack.setItem(slot, item)
    } else backpack.setItem(slot, undefined)
    return true
}

function open(player, element) {
    if (!isBorn(player) || reading.has(player.id) || isCasting(player)) return
    if (element === elementOf(player)?.id || isAwakened(player, element)) {
        player.onScreenDisplay.setActionBar(msg("§e", t("scroll.already", t(`element.${element}`))))
        player.playSound("note.bass", { pitch: 0.7 })
        return
    }
    if (!takeOne(player, PREFIX + element)) return
    // o resultado é salvo antes da cena: sair do mundo no meio não dá outra chance nem perde o elemento
    const jutsu = Math.random() * 100 < SCROLLS.chance ? awakenElement(player, element) : undefined
    const { id } = player
    reading.add(id)
    let tick = 0
    const interval = mc.system.runInterval(() => {
        let ended = true
        try {
            if (player.isValid()) {
                ended = tick >= SUSPENSE
                if (ended) jutsu ? succeed(player, element, jutsu) : burn(player)
                else charge(player, element, tick)
            }
        } catch (error) {
            console.warn(`[element scroll] ${error}`)
        }
        tick++
        if (!ended) return
        mc.system.clearRun(interval)
        reading.delete(id)
    })
}

// As mãos repetem os selos enquanto o chakra do elemento sobe em volta do corpo
function charge(player, element, tick) {
    if (tick % 13 === 0) makeSeals(player)
    if (tick % 4 !== 0) return
    effect(player.dimension, "fox:fx_aura", player.location, 0.5 + tick / SUSPENSE, undefined, COLORS[element])
    sound(player.dimension, "respawn_anchor.charge", player.location, 0.5, 0.7 + tick / SUSPENSE)
}

function burn(player) {
    const { dimension: dim, location } = player, chest = up(location, 1.2)
    for (let i = 0; i < 12; i++) {
        const pos = { x: chest.x + Math.random() - 0.5, y: chest.y + Math.random() * 0.6, z: chest.z + Math.random() - 0.5 }
        try { dim.spawnParticle(i % 3 ? "minecraft:basic_smoke_particle" : "minecraft:basic_flame_particle", pos) } catch { }
    }
    sound(dim, "random.fizz", location, 0.8, 0.8)
    player.onScreenDisplay.setActionBar(msg("§8", t("scroll.ashes")))
}

function succeed(player, element, jutsu) {
    const { dimension: dim, location } = player, name = t(`element.${element}`), color = colorOf(element)
    effect(dim, "fox:fx_onda", up(location, 0.2), 1, undefined, COLORS[element])
    effect(dim, "fox:fx_aura", location, 3, undefined, COLORS[element])
    sound(dim, "random.totem", location, 0.8, 1.1)
    showTitle(player, msg(color, name), { subtitle: t("scroll.awakened"), fadeInDuration: 5, stayDuration: 50, fadeOutDuration: 20 })
    mc.world.sendMessage(msg(color, t("scroll.server", player.name, name)))
    announceLearned(player, jutsu)
}

mc.world.afterEvents.itemUse.subscribe(({ source, itemStack }) => {
    const element = itemStack.typeId.startsWith(PREFIX) && itemStack.typeId.slice(PREFIX.length)
    if (element && COLORS[element] && source instanceof mc.Player) mc.system.run(() => { if (source.isValid()) open(source, element) })
})
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => reading.delete(playerId))

//-----------------ONDE ENCONTRAR------------------------//
// Chefes dão uma quantidade certa a cada um que os feriu; os inimigos das invasões e outros raros têm uma chance, para quem os derrotou
const BOSS_SCROLLS = { "minecraft:wither": 1, "minecraft:ender_dragon": 1, "fox:shukaku": 2, "fox:kurama": 3 }
const DROP_CHANCE = { "minecraft:evocation_illager": 15, "minecraft:ravager": 15, "minecraft:vindicator": 3, "minecraft:pillager": 1, "minecraft:elder_guardian": 50, "minecraft:warden": 100 }
const amounts = { max: 64, integer: true }, percent = { max: 100 }
tune(["element_scrolls"], {
    awaken_chance_percent: [SCROLLS, "chance", percent],
    from_wither: [BOSS_SCROLLS, "minecraft:wither", amounts],
    from_ender_dragon: [BOSS_SCROLLS, "minecraft:ender_dragon", amounts],
    from_shukaku: [BOSS_SCROLLS, "fox:shukaku", amounts],
    from_kurama: [BOSS_SCROLLS, "fox:kurama", amounts],
    evoker_drop_percent: [DROP_CHANCE, "minecraft:evocation_illager", percent],
    ravager_drop_percent: [DROP_CHANCE, "minecraft:ravager", percent],
    vindicator_drop_percent: [DROP_CHANCE, "minecraft:vindicator", percent],
    pillager_drop_percent: [DROP_CHANCE, "minecraft:pillager", percent],
    elder_guardian_drop_percent: [DROP_CHANCE, "minecraft:elder_guardian", percent],
    warden_drop_percent: [DROP_CHANCE, "minecraft:warden", percent],
})

onDefeat((player, type) => {
    const amount = BOSS_SCROLLS[type] ?? (Math.random() * 100 < (DROP_CHANCE[type] ?? 0) ? 1 : 0)
    for (let i = 0; i < amount; i++) {
        const element = randomElement()
        giveScroll(player, element)
        player.sendMessage(msg("§6", t("scroll.found", t(`element.${element}`))))
    }
})
