import * as mc from "@minecraft/server"
import { addVec, distanceBetween, effect, frontOf, groundAt, normalize, register, shakeCamera, sound, up, yawOf } from "../jutsus/elements/base.js"
import { KURAMA, canHoldAnother } from "../ninja/jinchuuriki.js"
import { setHandsBusy } from "../ninja/seals.js"
import { showChainBar } from "../ninja/hud.js"
import { lockMovement } from "../ninja/inputLock.js"
import { clanOf } from "../ninja/playerData.js"
import { fail, msg, t as text } from "../ninja/text.js"
import { bindKurama, breakFree, dissolveKurama, exhaustedKurama, pullKurama, takeKurama } from "./kurama.js"

// O selamento da Kurama, com ela exausta:
//   1. Kongou Fuusa: as correntes saem do chão, a prendem e começa o cabo de guerra. Ela puxa sem parar e a barra desce;
//      cada clique a enche um pouco. Vazia, as correntes arrebentam e ela se levanta. Cheia, ela é dominada;
//   2. Hakke no Fuuin Shiki: ela vira chakra, entra no corpo de quem a prendeu e o selo aparece na barriga dele, de vez.
const ITEM = "kongou_fuusa"
const CHAINS = { reach: 40, start: 35, perClick: 4, drain: 18, heave: 2.2, uzumaki: 30 }, SEAL = { ticks: 110 }
const RISE = 40 // ticks das correntes saindo do chão e se fechando; a barra só começa a descer depois
// Os puxões da animação dela (presa_alto e presa_baixo, em animations/kurama), em segundos, de uma volta de 6
const HEAVES = [[0.35, 0.65], [2.25, 2.5], [4.05, 4.3]], LOOP = 6

//-----------------CLIQUES------------------------//
// Vale usar o item (um evento por aperto) e também atacar: um alvo invisível na frente dos olhos recebe os golpes
const clicks = new Map() // id do jogador -> { count, tick, hasStart, any: qualquer item conta, e nenhum é usado }
function click(player, fromStart) {
    const spot = clicks.get(player.id), now = mc.system.currentTick
    if (!spot || spot.tick === now) return
    // segurando o botão o jogo repete itemUse sozinho: se ele também avisa o início de cada aperto, só isso conta
    if (fromStart) spot.hasStart = true
    else if (fromStart === false && spot.hasStart) return
    spot.tick = now
    spot.count++
}
const isChains = itemStack => itemStack?.typeId === `fox:${ITEM}`
mc.world.afterEvents.itemStartUse.subscribe(({ source, itemStack }) => { if (isChains(itemStack)) click(source, true) })
mc.world.afterEvents.itemUse.subscribe(({ source, itemStack }) => { if (isChains(itemStack)) click(source, false) })
mc.world.beforeEvents.itemUse.subscribe(event => {
    if (!clicks.get(event.source.id)?.any) return
    event.cancel = true
    mc.system.run(() => { if (event.source.isValid()) click(event.source) })
})
mc.world.afterEvents.entityHitEntity.subscribe(({ damagingEntity }) => click(damagingEntity), { entityTypes: ["minecraft:player"] })
mc.world.afterEvents.entityHitBlock.subscribe(({ damagingEntity }) => click(damagingEntity), { entityTypes: ["minecraft:player"] })

const inFrontOfEyes = player => up(addVec(player.getHeadLocation(), player.getViewDirection(), 1.9), -0.8)

//-----------------EFEITOS------------------------//
/** Chakra dela correndo de um ponto a outro */
export function river(dim, from, to) {
    const dir = normalize(addVec(to, from, -1)), size = distanceBetween(from, to)
    effect(dim, "fox:ku_rio", from, size, dir)
    effect(dim, "fox:ku_brasas", from, size, dir)
}
function clank(dim, pos, volume = 2) {
    sound(dim, "random.anvil_land", pos, volume * 0.5, 1.5 + Math.random() * 0.3)
    sound(dim, "dig.chain", pos, volume, 0.6 + Math.random() * 0.2)
}
// De onde cada corrente brota, em blocos à frente e para o lado dela, e em que tick começa a sair: os mesmos do modelo
// (geometry.kurama_correntes) e da animação correntes_sair. A última, atrás, é uma só; as outras são pares
const HOLES = [[20.2, 12.8], [11.2, 13.5], [5.2, 19.5], [-8.2, 17.2], [-20.2, 21], [-36, 0]].map(([front, side], i) => ({ front, side, start: 1 + Math.round(i * 3.9) }))
/** Os buracos no chão de verdade, que pode ser mais alto ou mais baixo do que os pés dela */
function holesOf(boss) {
    const yaw = boss.getRotation().y * Math.PI / 180, dir = { x: -Math.sin(yaw), z: Math.cos(yaw) }, base = boss.location
    return HOLES.flatMap(({ front, side, start }) => (side ? [side, -side] : [0]).map(across => {
        const pos = { x: base.x + dir.x * front - dir.z * across, y: base.y, z: base.z + dir.z * front + dir.x * across }
        return { start, pos: { ...pos, y: (groundAt(boss.dimension, pos, 6, 10) ?? base.y) + 0.1 } }
    }))
}
/** A terra se abrindo em volta de uma corrente */
function crack(dim, pos, size) {
    effect(dim, "fox:te_pedras", pos, size)
    effect(dim, "fox:te_poeira", pos, size * 1.2)
}
function selfFace(player, spot) { // de frente para ela, no começo
    const dir = normalize(addVec(spot, player.location, -1))
    try { player.setRotation({ x: -10, y: yawOf(dir) }) } catch { }
}

//-----------------1: KONGOU FUUSA------------------------//
/**
 * O cabo de guerra. Devolve true se a barra encheu. Serve também para arrancar o chakra dela (ninja/kuramaTrial.js):
 * rules: os números da barra. title: o que aparece enquanto as correntes sobem. low: a frase de quando está perdendo.
 * any: qualquer item conta como clique. onPull: chamado a cada tick com a barra, de 0 a 1.
 */
export function* tugOfWar(player, boss, { rules = CHAINS, title = "Kongou Fuusa", low = "chains.breaking", any = false, onPull } = {}) {
    const dim = player.dimension, base = { ...boss.location }, spot = { count: 0, tick: mc.system.currentTick, hasStart: false, any }
    const drain = rules.drain * (clanOf(player)?.id === "uzumaki" ? 1 - rules.uzumaki / 100 : 1) / 20
    let bar = rules.start, target
    bindKurama(boss)
    const holes = holesOf(boss)
    pullKurama(boss, bar / 100)
    clicks.set(player.id, spot)
    try {
        sound(dim, "beacon.activate", player.location, 2, 0.7)
        for (let t = 0; t < RISE; t++) {
            lockMovement(player, 3)
            if (!boss.isValid()) return false
            for (const { start, pos } of holes) { // o chão racha, a corrente rompe e continua subindo por 13 ticks
                if (t === start - 1 || t === start + 1) crack(dim, pos, 2.6)
                if (t > start && t < start + 13 && (t - start) % 4 === 0) crack(dim, pos, 1.6)
                if (t !== start) continue
                effect(dim, "fox:ku_faisca", up(pos, 0.4), 2.5, { x: 0, y: 1, z: 0 })
                sound(dim, "dig.stone", pos, 3, 0.6)
                clank(dim, pos, 3)
            }
            if (t === 14) {
                sound(dim, "mob.ravager.roar", base, 5, 0.5)
                shakeCamera(player, 1.2, 0.8)
            }
            showChainBar(player, bar / 100)
            player.onScreenDisplay.setActionBar(msg("§6§l", title))
            if (t % 8 === 0) player.playAnimation("animation.jutsu.invocar", { blendOutTime: 0.2 })
            yield 1
        }
        spot.count = 0
        for (let t = 0; ; t++) {
            if (!boss.isValid() || player.dimension.id !== dim.id) return false
            lockMovement(player, 3)
            if (!target?.isValid()) target = dim.spawnEntity("fox:clique", inFrontOfEyes(player))
            else target.teleport(inFrontOfEyes(player), { keepVelocity: false })

            const second = ((RISE + t) / 20) % LOOP, heaving = HEAVES.some(([from, to]) => second >= from && second < to)
            if (HEAVES.some(([from]) => Math.abs(second - from) < 0.026)) { // ela dá um tranco
                for (const { pos } of holes) if (Math.random() < 0.5) {
                    effect(dim, "fox:ku_faisca", up(pos, 1), 2, { x: 0, y: 1, z: 0 })
                    crack(dim, pos, 1.6)
                }
                clank(dim, base, 4)
                sound(dim, "mob.ravager.roar", base, 3.5, 0.55 + Math.random() * 0.15)
                shakeCamera(player, 0.7, 0.3)
            }
            bar -= drain * (heaving ? rules.heave : 1)
            if (spot.count) {
                bar += spot.count * rules.perClick
                spot.count = 0
                player.playSound("dig.chain", { pitch: 0.8 + bar / 130, volume: 0.6 })
                effect(dim, "fox:ku_faisca", inFrontOfEyes(player), 0.6, frontOf(player))
            }
            if (bar <= 0) return false
            if (bar >= 100) return true
            showChainBar(player, bar / 100)
            if (t % 2 === 0) {
                pullKurama(boss, bar / 100)
                player.onScreenDisplay.setActionBar(msg("§l", bar < 25 ? "§c" : t % 12 < 6 ? "§e" : "§f", text(bar < 25 ? low : "chains.click")))
            }
            onPull?.(bar / 100, t)
            if (t % 5 === 0) effect(dim, "fox:ku_aura", base, 1.2 + (1 - bar / 100) * 1.6)
            if (t % 30 === 10) sound(dim, "mob.warden.heartbeat", player.location, 1.5, 0.8 + bar / 200)
            yield 1
        }
    } finally {
        clicks.delete(player.id)
        showChainBar(player)
        if (target?.isValid()) target.remove()
    }
}

export function snap(player, boss, shout) { // as correntes arrebentam
    const dim = boss.dimension, base = boss.location
    for (const { pos } of holesOf(boss)) { // e o que sobrou delas volta para dentro da terra
        const middle = addVec(pos, addVec(up(base, 9), pos, -1), 0.6)
        effect(dim, "fox:ku_faisca", middle, 4, { x: 0, y: 0.6, z: 0 })
        crack(dim, pos, 2)
    }
    effect(dim, "fox:rin_onda", up(base, 1), 12)
    sound(dim, "random.anvil_break", base, 5, 0.6)
    sound(dim, "random.explode", base, 3, 0.9)
    shakeCamera(player, 2, 0.8)
    if (!shout) player.onScreenDisplay.setActionBar(msg("§c§l", text("chains.broke")))
    breakFree(boss, shout)
}

//-----------------2: HAKKE NO FUUIN SHIKI------------------------//
/** Ela vira chakra e entra no jogador. Devolve true se acabou */
export function* drawIn(player, boss, { ticks = SEAL.ticks, title = "Hakke no Fuuin Shiki", onFlow } = {}) {
    const dim = player.dimension, base = { ...boss.location }, spot = { ...player.location }, belly = up(spot, 1), circle = up(spot, 0.06)
    const seal = (size, seconds) => effectSeal(dim, circle, size, seconds)
    sound(dim, "random.totem", spot, 1.2, 0.7)
    sound(dim, "beacon.power", spot, 2, 0.6)
    seal(4.5, ticks / 20 + 1)
    pullKurama(boss, 1)
    for (let t = 0; t < ticks; t++) {
        if (!boss.isValid() || player.dimension.id !== dim.id) return false
        lockMovement(player, 3)
        const part = t / ticks, left = 1 - part * part * 0.97
        dissolveKurama(boss, part)
        const peel = () => { // sai do corpo inteiro, cada vez mais baixo, porque ela encolhe
            const a = Math.atan2(spot.z - base.z, spot.x - base.x) + (Math.random() - 0.5) * 4, r = (4 + Math.random() * 6) * left
            return addVec(base, { x: Math.cos(a) * r, y: (2 + Math.random() * 16) * left, z: Math.sin(a) * r })
        }
        river(dim, peel(), belly)
        onFlow?.(peel(), belly, part)
        if (t % 2 === 0) river(dim, peel(), belly)
        if (t % 5 === 0) effect(dim, "fox:ku_vortice", up(base, 0.3), 2 + 7 * left)
        if (t % 6 === 0) effect(dim, "fox:ku_suga", belly, 0.9 + part * 1.4)
        if (t % 34 === 0) player.playAnimation("animation.jutsu.alma", { blendOutTime: 0.2 })
        if (t % 20 === 0) {
            sound(dim, "mob.warden.heartbeat", spot, 2, 0.7 + part * 0.6)
            sound(dim, "respawn_anchor.charge", spot, 1.2, 0.6 + part * 0.8)
            shakeCamera(player, 0.3 + part * 0.5, 1)
        }
        if (t === Math.round(ticks * 0.35)) sound(dim, "mob.ravager.roar", base, 5, 0.45)
        if (t % 2 === 0) player.onScreenDisplay.setActionBar(msg("§6§l", title))
        yield 1
    }
    return true
}
function effectSeal(dim, pos, size, seconds) {
    const vars = new mc.MolangVariableMap()
    vars.setFloat("variable.tam", size)
    vars.setFloat("variable.vida", seconds)
    try { dim.spawnParticle("fox:ku_selo", pos, vars) } catch { }
}

register({
    item: ITEM, tuneAt: ["jinchuuriki", "Kongou Fuusa"],
    settings: {
        range: [CHAINS, "reach", { min: 15, max: 64 }], bar_start_percent: [CHAINS, "start", { min: 5, max: 95 }],
        bar_percent_per_click: [CHAINS, "perClick", { min: 0.5, max: 100 }], bar_drain_percent_per_second: [CHAINS, "drain", { max: 200 }],
        drain_multiplier_when_she_pulls: [CHAINS, "heave", { min: 1, max: 10 }], uzumaki_drain_reduction_percent: [CHAINS, "uzumaki", { max: 100 }],
        seconds_to_seal: [SEAL, "ticks", { min: 1, max: 60, x: 20 }],
    },
    cost: 50, cooldown: 5, holdable: true,
    prepare(player) {
        if (KURAMA.isHolder(player)) return fail("kurama_already_yours")
        if (!canHoldAnother(player)) return fail("other_beast")
        if (!KURAMA.hasRoom()) return fail("kurama_already_sealed", KURAMA.names())
        const boss = exhaustedKurama(player.dimension, player.location, CHAINS.reach)
        return boss ? { boss } : fail("kurama_not_exhausted")
    },
    *execute(player, { boss }) {
        const dim = player.dimension
        let sealed = false, won = false
        selfFace(player, boss.location)
        const { id } = player
        setHandsBusy(id, true) // os cliques puxam as correntes, não dão socos
        try {
            won = yield* tugOfWar(player, boss)
            if (!won) return
            clank(dim, boss.location, 5)
            sealed = yield* drawIn(player, boss)
            sealed &&= KURAMA.hasRoom()
            if (!sealed) return
            const spot = player.location, belly = up(spot, 1)
            takeKurama(boss)
            KURAMA.set(player, true)
            useUp(player)
            effect(dim, "fox:ku_suga", belly, 3)
            yield 8
            burst(dim, spot)
            sound(dim, "random.explode", spot, 1.5, 0.8)
            sound(dim, "mob.enderdragon.growl", spot, 3, 0.7)
            shakeCamera(player, 1.4, 0.7)
            mc.world.sendMessage(msg("§6", text("jinchuuriki_kurama.sealed", player.name)))
            player.onScreenDisplay.setActionBar(msg("§6", text("jinchuuriki_kurama.now")))
        } finally {
            setHandsBusy(id, false)
            if (!sealed && boss.isValid()) snap(player, boss)
        }
    },
})
/** Onda e redemoinho do chakra dela saindo de um ponto */
function burst(dim, spot) {
    const vars = new mc.MolangVariableMap()
    vars.setFloat("variable.vel", 14)
    vars.setFloat("variable.vida", 0.6)
    try { dim.spawnParticle("fox:ku_onda", up(spot, 0.3), vars) } catch { }
    effect(dim, "fox:ku_vortice", spot, 2)
    effect(dim, "fox:ku_faisca", up(spot, 1), 3, { x: 0, y: 1, z: 0 })
}
// As correntes ficam no selo: o item é gasto, a não ser no criativo
function useUp(player) {
    if (player.getGameMode() === mc.GameMode.creative) return
    const backpack = player.getComponent("minecraft:inventory")?.container
    for (let i = 0; i < (backpack?.size ?? 0); i++) if (isChains(backpack.getItem(i))) return backpack.setItem(i, undefined)
}
// quem saiu do mundo no meio volta sem a barra e sem o alvo
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => clicks.delete(playerId))
