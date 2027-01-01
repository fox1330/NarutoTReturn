import * as mc from "@minecraft/server"
import { addVec, effect, shakeCamera, sound, up } from "../jutsus/elements/base.js"
import { chakraEffect } from "../transformation.js"
import { bodyOf, showMode } from "./gateBody.js"
import { lockMovement } from "./inputLock.js"

// Enquanto o selo é solto no portão (unseal.js), o corpo que ficou no mundo (gateBody.js) se transforma: treme, o chakra
// vaza, os mantos crescem um depois do outro e blocos de chakra brotam do chão e se fecham em volta dele.
// Quando o jogador volta, está dentro desse casulo: ele termina de se fechar, pulsa e se abre no Kc_cloak 4.
// Blocos e partículas (m4_) usam as cores do Kc_cloak 4: vinho e vermelho.
const COCOON = "fox:casulo_chakra"
const CLOSING = 0, CLOSED = 1, OPENING = 2, HALFWAY = 3 // fox:fase. HALFWAY: aparece já pela metade, para quem não viu o começo
const CLOAKS = [["kc_cloak1", 0.26], ["kc_cloak2", 0.56], ["kc_cloak3", 0.84]] // em que parte do fechamento cada manto aparece
const LOADING = 100 // ticks: quanto espera o lugar carregar quando ele volta
const INSIDE = 44, OUTSIDE = 28 // ticks: dentro do casulo depois de voltar; olhando de fora depois que ele se abre
const POSE = "animation.corpo_selo.tensao"

const cocoons = new Map() // id do jogador -> casulo
const cocoonOf = id => cocoons.get(id)?.isValid() ? cocoons.get(id) : undefined
function removeCocoon(id) {
    cocoonOf(id)?.remove()
    cocoons.delete(id)
}
function addCocoon(id, { dimension, location }, phase) {
    removeCocoon(id)
    const cocoon = dimension.spawnEntity(COCOON, location)
    cocoon.setProperty("fox:fase", phase)
    cocoons.set(id, cocoon)
}
/** O mesmo, mas devolve false se o lugar não estiver carregado: longe de todos, o jogo não deixa criar nada ali */
function tryCocoon(id, spot, phase) {
    try { addCocoon(id, spot, phase) } catch { return false }
    return true
}

function wave(dim, pos, speed, seconds) {
    const vars = new mc.MolangVariableMap()
    vars.setFloat("variable.vel", speed)
    vars.setFloat("variable.vida", seconds)
    try { dim.spawnParticle("fox:m4_onda", up(pos, 0.2), vars) } catch { }
}
/** O chakra que explode quando o casulo se abre */
export function openingBurst({ dimension: dim, location }) {
    wave(dim, location, 14, 0.6)
    effect(dim, "fox:m4_vortice", location, 2)
    effect(dim, "fox:m4_faisca", up(location, 1), 3, { x: 0, y: 1, z: 0 })
}
/** power: de 0 a 1, quanto o chakra já tomou conta */
function leak(entity, t, power) {
    const { dimension: dim, location: pos } = entity, side = () => (Math.random() - 0.5) * 1.6
    if (t % 4 === 0) {
        chakraEffect(entity, "fox:fx_aura", 0.1 + power * 0.2, 0)
        effect(dim, "fox:m4_brasas", addVec(pos, { x: side(), y: 0.2, z: side() }), 2 + power * 2, { x: 0, y: 1, z: 0 })
    }
    if (t % 6 === 0) effect(dim, "fox:m4_suga", up(pos, 1), 0.7 + power * 1.5)
    if (t % 9 === 0 && power > 0.1) effect(dim, "fox:m4_vortice", pos, 0.8 + power * 1.3)
}

/** Um tick do corpo se transformando. tear: quando o papel é arrancado. flood: quando o jogador sai do portão */
export function awaken(player, t, tear, flood) {
    const { id } = player, body = bodyOf(id)
    if (!body) return // o lugar não está carregado: ninguém está vendo
    const { dimension: dim, location: pos } = body, closing = Math.max(0, (t - tear) / (flood - tear))
    if (!body.getProperty("fox:soltando")) body.setProperty("fox:soltando", true)
    leak(body, t, closing)
    const beat = t < tear ? 15 : 11
    if (t % beat === 0) sound(dim, "mob.warden.heartbeat", pos, 2, 0.7 + closing * 0.7)
    if (t === tear) { // o selo rompe: o chão racha e os blocos começam a subir
        tryCocoon(id, body, CLOSING)
        chakraEffect(body, "fox:fx_pedras", 0.4, 0)
        effect(dim, "fox:m4_faisca", up(pos, 1), 3, { x: 0, y: 1, z: 0 })
        wave(dim, pos, 13, 0.7)
        sound(dim, "random.explode", pos, 2, 0.8)
        sound(dim, "mob.ravager.roar", pos, 2, 0.6)
    }
    if (t > tear && t % 10 === 0 && !cocoonOf(id)) tryCocoon(id, body, HALFWAY) // o lugar só carregou agora
    if (t > tear && t % 20 === 0) {
        chakraEffect(body, "fox:fx_pedras", 0.2 + closing * 0.2, 0)
        wave(dim, pos, 7 + closing * 6, 0.6)
    }
    for (const [mode, part] of CLOAKS) if (t === tear + Math.round((flood - tear) * part)) {
        showMode(id, mode)
        effect(dim, "fox:m4_faisca", up(pos, 1.2), 2.4, { x: 0, y: 1, z: 0 })
        sound(dim, "mob.enderdragon.flap", pos, 2, 0.6)
        sound(dim, "fire.ignite", pos, 2, 0.6)
    }
}
/** O selo não chegou a ser solto: o corpo volta ao normal */
export function stopAwakening(id) {
    removeCocoon(id)
    showMode(id, undefined)
    bodyOf(id)?.setProperty("fox:soltando", false)
}

//-----------------DE VOLTA AO MUNDO------------------------//
// De frente para ele e um pouco de cima; se houver parede, por outro lado
function outsideView(player) {
    const { dimension: dim, location } = player, center = up(location, 1.3), yaw = player.getRotation().y
    let best
    for (const turn of [25, -25, 70, -70, 115, -115, 155, -155]) {
        const angle = (yaw + turn) * Math.PI / 180, raw = { x: -Math.sin(angle), y: 0.24, z: Math.cos(angle) }, size = Math.hypot(raw.x, raw.y, raw.z)
        const dir = { x: raw.x / size, y: raw.y / size, z: raw.z / size }
        let hit
        try { hit = dim.getBlockFromRay(center, dir, { maxDistance: 8, includePassableBlocks: false }) } catch { continue } // passa por um lugar que não está carregado
        const free = hit ? Math.hypot(hit.block.location.x + 0.5 - center.x, hit.block.location.y + 0.5 - center.y, hit.block.location.z + 0.5 - center.z) - 1.4 : 7
        if (!best || free > best.free + 0.5) best = { free, dir }
        if (free >= 6.5) break
    }
    if (!best || best.free < 3) return // apertado demais: fica nos olhos dele
    const far = Math.min(6.8, best.free)
    return { location: addVec(center, { x: best.dir.x * far, y: best.dir.y * far, z: best.dir.z * far }), facingLocation: center }
}

/** O jogador acabou de voltar, dentro do casulo. opened(true) quando ele se abre; opened(false) se não der para continuar */
export function closeCocoon(player, showOutside, opened) {
    const { id } = player, alive = () => player.isValid() && player.getComponent("minecraft:health").currentValue > 0
    let t = 0, waited = 0, open = false, outside = false
    const finish = () => {
        mc.system.clearRun(interval)
        removeCocoon(id)
        if (outside && player.isValid()) player.camera.clear()
        if (!open) opened(false)
    }
    const step = () => {
        if (!alive()) return finish()
        const pos = player.location
        if (t < INSIDE) {
            if (cocoonOf(id)) { if (t === 0) cocoonOf(id).setProperty("fox:fase", CLOSED) }
            else if (!tryCocoon(id, player, t < 12 ? HALFWAY : CLOSED) && t === 0 && waited++ < LOADING) return lockMovement(player, 4) // o lugar ainda está carregando
            if (t === 0) {
                player.playAnimation(POSE, { blendOutTime: 0.25, stopExpression: "q.has_property('fox:modes') ? q.property('fox:modes') != 'kc_cloak3' : 1.0" })
                const view = showOutside && outsideView(player)
                if (view) {
                    player.camera.setCamera("minecraft:free", view)
                    outside = true
                }
            }
            leak(player, t, 0.5 + t / INSIDE / 2)
            if (t % 9 === 0) sound(player.dimension, "mob.warden.heartbeat", pos, 3, 1 + t / INSIDE * 0.6)
            if (t % 11 === 0) shakeCamera(player, 0.4 + t / INSIDE, 0.6)
        } else if (t === INSIDE) {
            open = true
            cocoonOf(id)?.setProperty("fox:fase", OPENING)
            opened(true)
        }
        if (t < INSIDE || outside) lockMovement(player, 4)
        if (t++ >= INSIDE + OUTSIDE) finish()
    }
    const interval = mc.system.runInterval(() => {
        try { step() } catch (error) {
            console.warn(`[awakening] ${error}`)
            finish()
        }
    })
}

// Casulo sem dono: do mundo que foi fechado no meio, ou de um lugar que só carregou agora
const isLost = entity => entity.isValid() && entity.typeId === COCOON && ![...cocoons.values()].some(cocoon => cocoon.id === entity.id)
mc.world.afterEvents.entityLoad.subscribe(({ entity }) => { if (isLost(entity)) entity.remove() })
mc.system.run(() => {
    for (const id of ["overworld", "nether", "the_end"]) for (const entity of mc.world.getDimension(id).getEntities({ type: COCOON })) if (isLost(entity)) entity.remove()
})
