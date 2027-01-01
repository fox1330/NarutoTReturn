import * as mc from "@minecraft/server"
import { addVec, distanceBetween, effect, frontOf, groundAt, normalize, register, shakeCamera, sound, up, yawOf } from "../jutsus/elements/base.js"
import { canHoldAnother, hasRoom, holderNames, isJinchuuriki, setJinchuuriki } from "../ninja/jinchuuriki.js"
import { lockMovement } from "../ninja/inputLock.js"
import { rewardSealing } from "../ninja/points.js"
import { fail, msg, t as text } from "../ninja/text.js"
import { dissolve, exhaustedNear, lyingSpot, takeAway } from "./shukaku.js"

// O Shukaku foi selado numa chaleira antes de ser selado numa pessoa, e aqui é igual, em duas etapas:
//   1. chaleira vazia (fox:chaleira_selamento) segurada perto dele exausto: ele vira areia e entra nela;
//   2. chaleira cheia (fox:chaleira_shukaku) segurada: Shishou Fuuin, e quem a segura vira jinchuuriki.
// Levar dano, ou soltar o botão, interrompe. A chaleira cheia é um item comum: dá para entregar, guardar e roubar.
const EMPTY = "chaleira_selamento", FULL = "chaleira_shukaku"
const KETTLE = { ticks: 100, reach: 30 }, BODY = { ticks: 100 }

const wounded = new Map() // id do jogador -> tick do último dano
mc.world.afterEvents.entityHurt.subscribe(({ hurtEntity, damage }) => {
    if (damage > 0) wounded.set(hurtEntity.id, mc.system.currentTick)
}, { entityTypes: ["minecraft:player"] })
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => wounded.delete(playerId))

// Troca o item da mão, se ainda for ele. Devolve false se o jogador já não o tem
function replaceHeld(player, from, to) {
    const backpack = player.getComponent("minecraft:inventory")?.container, slot = player.selectedSlotIndex
    if (backpack?.getItem(slot)?.typeId !== `fox:${from}`) return false
    backpack.setItem(slot, to && new mc.ItemStack(`fox:${to}`, 1))
    return true
}

const bar = part => "§e" + "▌".repeat(Math.round(part * 20)) + "§8" + "▌".repeat(20 - Math.round(part * 20))
/** Areia correndo de um ponto a outro */
function river(dim, from, to) { // o mesmo, grosso, para o corpo inteiro do Shukaku
    const dir = normalize(addVec(to, from, -1)), size = distanceBetween(from, to)
    effect(dim, "fox:ar_rio", from, size, dir)
    effect(dim, "fox:ar_rio_graos", from, size, dir)
}
function stream(dim, from, to, cloud = true) {
    const dir = normalize(addVec(to, from, -1)), size = distanceBetween(from, to)
    effect(dim, "fox:ar_fluxo", from, size, dir)
    if (cloud) effect(dim, "fox:ar_fluxo_nuvem", from, size, dir)
}

// O que as duas etapas têm em comum: a chaleira no ar, a espera e o que interrompe. Devolve true se chegou ao fim
function* ritual(player, charge, { spot, total, onTick }) {
    const start = mc.system.currentTick, dim = player.dimension
    for (let t = 0; t < total; t++) {
        const hit = (wounded.get(player.id) ?? -1) >= start
        if (hit || !charge.holding() || player.dimension.id !== dim.id || distanceBetween(player.location, spot) > 4 || onTick(t, t / total) === false) {
            player.onScreenDisplay.setActionBar(msg("§c", text(hit ? "sealing.hit" : "sealing.stopped")))
            sound(dim, "random.fizz", player.location, 1.5, 0.6)
            return false
        }
        lockMovement(player, 3)
        if (t % 2 === 0) player.onScreenDisplay.setActionBar(msg("§6", text("sealing.progress"), " ", bar(t / total)))
        yield 1
    }
    return true
}

function placeKettle(player, distance, height) {
    const pos = up(addVec(player.location, frontOf(player), distance), height), kettle = player.dimension.spawnEntity("fox:areia_chaleira", pos)
    kettle.teleport(pos, { rotation: { x: 0, y: yawOf(frontOf(player)) } }) // o bico aponta para longe de quem sela
    return { kettle, pos }
}
const placeSeal = (dim, pos, size) => {
    const seal = dim.spawnEntity("fox:areia_selo", pos)
    seal.setProperty("fox:tamanho", size)
    return seal
}
const finish = (...entities) => { // somem com a animação
    for (const entity of entities) if (entity?.isValid()) entity.setProperty("fox:fase", 2)
    mc.system.runTimeout(() => { for (const entity of entities) if (entity?.isValid()) entity.remove() }, 8)
}

//-----------------1: SELAR NA CHALEIRA------------------------//
register({
    item: EMPTY, tuneAt: ["jinchuuriki", "Sealing Kettle"],
    settings: { seconds_to_seal: [KETTLE, "ticks", { min: 0.5, max: 60, x: 20 }], range: [KETTLE, "reach", { min: 8, max: 64 }] },
    cost: 50, cooldown: 2, holdable: true, gesture: "invocar",
    prepare(player) {
        if (!hasRoom()) return fail("already_sealed", holderNames())
        const boss = exhaustedNear(player.dimension, player.location, KETTLE.reach)
        return boss ? { boss } : fail("not_exhausted")
    },
    *execute(player, { boss }, charge) {
        const dim = player.dimension, base = { ...boss.location }
        const { kettle, pos } = placeKettle(player, 1.7, 1.1), mouth = up(addVec(pos, frontOf(player), 0.3), 0.75)
        const ground = groundAt(dim, base, 3, 8) ?? base.y, seal = placeSeal(dim, { ...base, y: ground }, 4)
        let sealed = false
        try {
            sound(dim, "beacon.activate", pos, 2, 0.6)
            sound(dim, "dig.sand", pos, 2, 0.6)
            shakeCamera(player, 0.5, 0.8)
            sealed = yield* ritual(player, charge, {
                spot: { ...player.location }, total: KETTLE.ticks,
                onTick(t, part) {
                    if (!boss.isValid()) return false
                    const left = 1 - part * part * 0.97
                    dissolve(boss, part)
                    // sai do corpo caído inteiro, cada vez de um ponto mais perto do selo, porque ele encolhe e gira
                    const peel = () => lyingSpot(boss, left)
                    const skin = peel()
                    river(dim, skin, mouth)
                    if (t % 2 === 0) river(dim, peel(), mouth)
                    if (t % 5 === 0) {
                        effect(dim, "fox:ar_vortice", up(base, 0.3), 2 + 7 * left)
                        effect(dim, "fox:ar_vortice_nuvem", up(base, 0.3), 2 + 6 * left)
                    }
                    if (t % 4 === 0) effect(dim, "fox:ar_cortina", skin, 3)
                    if (t % 6 === 0) effect(dim, "fox:ar_suga", mouth, 0.9 + part)
                    if (t % 20 === 0) {
                        sound(dim, "dig.sand", base, 4, 0.5 + part * 0.6)
                        sound(dim, "mob.warden.sonic_charge", pos, 1.2, 0.6 + part * 0.7)
                        shakeCamera(player, 0.3 + part * 0.5, 1)
                    }
                    if (t === Math.round(KETTLE.ticks * 0.45)) sound(dim, "mob.ravager.roar", base, 4, 0.55)
                    return true
                },
            })
            if (!sealed) return
            // a última areia entra de uma vez, e a tampa bate com o lacre
            for (let i = 0; i < 5; i++) river(dim, up(base, 0.4 + i * 0.5), mouth)
            effect(dim, "fox:ar_onda", up(base, 0.3), 9)
            effect(dim, "fox:ar_anel", up(base, 0.4), 10)
            rewardSealing(boss, player)
            takeAway(boss)
            seal.setProperty("fox:fase", 1)
            yield 9
            kettle.setProperty("fox:fase", 1)
            yield 3
            effect(dim, "fox:ar_anel", up(pos, 0.3), 3)
            effect(dim, "fox:ar_graos", up(pos, 0.5), 1.4)
            effect(dim, "fox:ar_nuvem", up(pos, 0.3), 1)
            sound(dim, "random.anvil_land", pos, 1.5, 0.7)
            sound(dim, "random.totem", pos, 0.8, 0.7)
            shakeCamera(player, 1, 0.4)
            if (replaceHeld(player, EMPTY, FULL)) mc.world.sendMessage(msg("§6", text("sealing.in_kettle", player.name)))
            yield 26
        } finally {
            // interrompido: ele fica como estava, exausto, e o tempo volta a correr
            if (!sealed && boss.isValid()) dissolve(boss, 0)
            finish(kettle, seal)
        }
    },
})

//-----------------2: SHISHOU FUUIN------------------------//
register({
    item: FULL, tuneAt: ["jinchuuriki", "Shishou Fuuin"],
    settings: { seconds_to_seal: [BODY, "ticks", { min: 0.5, max: 60, x: 20 }] },
    cost: 50, cooldown: 2, holdable: true, gesture: "alma",
    prepare(player) {
        if (isJinchuuriki(player)) return fail("already_jinchuuriki")
        if (!canHoldAnother(player)) return fail("other_beast")
        return hasRoom() ? {} : fail("already_sealed", holderNames())
    },
    *execute(player, context, charge) {
        const dim = player.dimension, spot = { ...player.location }, belly = up(spot, 1), open = Math.round(BODY.ticks * 0.12)
        const { kettle, pos } = placeKettle(player, 1.9, 0.9), seal = placeSeal(dim, up(spot, 0.02), 0.75), mouth = up(pos, 0.7)
        kettle.setProperty("fox:cheia", true)
        kettle.teleport(pos, { rotation: { x: 0, y: yawOf(frontOf(player)) + 180 } })
        let done = false
        try {
            sound(dim, "beacon.activate", pos, 1.5, 0.8)
            done = yield* ritual(player, charge, {
                spot, total: BODY.ticks,
                onTick(t, part) {
                    if (t === open) { // o lacre rasga e a tampa voa
                        kettle.setProperty("fox:fase", 1)
                        effect(dim, "fox:ar_jorro", mouth, 2.6)
                        effect(dim, "fox:ar_fitas", mouth, 1)
                        effect(dim, "fox:ar_nuvem", mouth, 1.2)
                        sound(dim, "random.explode", pos, 0.8, 1.4)
                        sound(dim, "mob.ravager.roar", pos, 1.5, 0.6)
                        shakeCamera(player, 0.6, 0.6)
                    }
                    if (t < open) return true
                    // sai pela tampa, dá a volta por cima e entra na barriga
                    const a = t * 0.42, turn = { x: Math.cos(a) * 2.1, y: 2.6 + Math.sin(t * 0.21) * 0.5, z: Math.sin(a) * 2.1 }, top = addVec(spot, turn)
                    stream(dim, mouth, top, t % 3 === 0)
                    stream(dim, top, belly, t % 3 === 1)
                    if (t % 5 === 0) {
                        effect(dim, "fox:ar_vortice", spot, 1.5 + part * 0.7)
                        effect(dim, "fox:ar_vortice_nuvem", spot, 1.4 + part * 0.6)
                    }
                    if (t % 6 === 0) effect(dim, "fox:ar_suga", belly, 1.2)
                    if (t % 20 === 0) {
                        sound(dim, "dig.sand", spot, 3, 0.5 + part * 0.7)
                        sound(dim, "mob.warden.heartbeat", spot, 2, 0.7 + part * 0.5)
                        shakeCamera(player, 0.2 + part * 0.5, 1)
                    }
                    if (t === Math.round(BODY.ticks * 0.5)) player.setProperty("fox:selo", true)
                    return true
                },
            })
            if (!done) return
            done = hasRoom() && replaceHeld(player, FULL) // dois jogadores ao mesmo tempo: só o primeiro fica com ele
            if (!done) return
            setJinchuuriki(player, true)
            seal.setProperty("fox:fase", 1)
            effect(dim, "fox:ar_suga", belly, 3)
            effect(dim, "fox:ar_suga_nuvem", belly, 2.6)
            yield 9
            for (const [name, tam] of [["ar_onda", 5], ["ar_anel", 6], ["ar_coroa", 2.4], ["ar_fitas", 2], ["ar_graos", 2.6]]) effect(dim, `fox:${name}`, up(spot, 0.2), tam)
            sound(dim, "random.explode", spot, 1.5, 0.8)
            sound(dim, "mob.ravager.roar", spot, 2.5, 0.75)
            sound(dim, "random.totem", spot, 0.8, 0.8)
            shakeCamera(player, 1.4, 0.7)
            mc.world.sendMessage(msg("§e", text("jinchuuriki.sealed", player.name)))
            player.onScreenDisplay.setActionBar(msg("§e", text("jinchuuriki.now")))
            yield 70 // o selo continua aceso na barriga mais um pouco
        } finally {
            if (player.isValid()) player.setProperty("fox:selo", false)
            finish(kettle, seal)
        }
    },
})
mc.world.afterEvents.playerSpawn.subscribe(({ player }) => { if (player.getProperty("fox:selo")) player.setProperty("fox:selo", false) })
