import * as mc from "@minecraft/server"
import { tune } from "./loadBalance.js"
import { mangekyouOf, tomoeOf } from "./playerData.js"

// Sharingan: quem está com ele ligado às vezes lê o golpe e desvia de flechas e jutsus que voam.
// Só vale para o que vem pela frente, com os pés soltos, e há uma espera entre um desvio e outro.
// Os jutsus perguntam por tryDodge (projectileJutsu e Housenka, e os tiros dos chefes); o que é do jogo passa pelo laço no fim do arquivo.
const DODGE = { perTomoe: 15, mangekyou: 50, wait: 1.5, step: 0.9 }
tune(["doujutsu"], {
    sharingan_dodge_percent_per_tomoe: [DODGE, "perTomoe", { max: 100 }],
    mangekyou_dodge_percent: [DODGE, "mangekyou", { max: 100 }],
    dodge_wait_seconds: [DODGE, "wait", { max: 60 }],
})
const SUSANOO = new Set(["susanoot1", "psusanoo", "susanoo", "susanoop"]) // dentro dele o corpo não se mexe assim
const nextDodge = new Map() // id do jogador -> tick em que pode desviar de novo

/** Com qualquer tomoe ou mangekyou nos olhos */
export const hasSharinganOn = player => tomoeOf(player) > 0 || !!mangekyouOf(player)
const chanceOf = player => mangekyouOf(player) ? DODGE.mangekyou : tomoeOf(player) * DODGE.perTomoe

const middleOf = player => ({ ...player.location, y: player.location.y + 1 })
function play(dim, name, pos, pitch) {
    try { dim.playSound(name, pos, { volume: 1, pitch }) } catch { }
}

// O lado livre de parede; com os dois livres, qualquer um
function freeSide(player, dir) {
    const flat = Math.hypot(dir.x, dir.z) || 1, side = { x: -dir.z / flat, y: 0, z: dir.x / flat }
    const sides = Math.random() < 0.5 ? [1, -1] : [-1, 1]
    for (const s of sides) {
        const way = { x: side.x * s, y: 0, z: side.z * s }
        if (!player.dimension.getBlockFromRay(middleOf(player), way, { maxDistance: 1.5, includePassableBlocks: false })) return way
    }
}

function canDodge(player, dir) {
    if (!hasSharinganOn(player) || SUSANOO.has(String(player.getProperty("fox:modes"))) || player.getComponent("minecraft:riding")) return false
    if (!player.inputPermissions.movementEnabled || mc.system.currentTick < (nextDodge.get(player.id) ?? 0)) return false
    const aim = player.getViewDirection()
    return aim.x * dir.x + aim.y * dir.y + aim.z * dir.z < 0 // o olho precisa ver o golpe chegar
}

// O passo para o lado, com o rastro vermelho dos olhos
function sidestep(player, way) {
    nextDodge.set(player.id, mc.system.currentTick + Math.round(DODGE.wait * 20))
    const dim = player.dimension, aim = player.getViewDirection()
    const vars = new mc.MolangVariableMap()
    vars.setFloat("variable.dx", way.x)
    vars.setFloat("variable.dy", 0)
    vars.setFloat("variable.dz", way.z)
    const eyes = player.getHeadLocation()
    try {
        dim.spawnParticle("fox:sh_rastro", { x: eyes.x + aim.x * 0.3, y: eyes.y, z: eyes.z + aim.z * 0.3 }, vars)
        dim.spawnParticle("fox:sh_passo", player.location, vars)
    } catch { } // chunk não carregado; é só visual
    const right = aim.x * way.z - aim.z * way.x > 0
    player.playAnimation(`animation.sharingan.desvio_${right ? "d" : "e"}`, { blendOutTime: 0.1 })
    try { player.applyKnockback(way.x, way.z, DODGE.step, 0.08) } catch { }
    play(dim, "mob.enderdragon.flap", player.location, 2)
}

/** true se o alvo desviou: quem perguntou não pode mais acertá-lo com este mesmo golpe. dir: para onde o golpe vai */
export function tryDodge(target, dir) {
    if (!(target instanceof mc.Player) || !canDodge(target, dir) || Math.random() * 100 >= chanceOf(target)) return false
    const way = freeSide(target, dir)
    if (!way) return false
    sidestep(target, way)
    return true
}

//-----------------FLECHAS E OUTROS PROJÉTEIS DO JOGO------------------------//
// Um sorteio por projétil, quando ele está a um instante de acertar. Se o jogador desvia, a flecha passa do outro lado.
const judged = new Map() // id do projétil -> tick em que foi sorteado
function watch(player) {
    const middle = middleOf(player), now = mc.system.currentTick
    for (const shot of player.dimension.getEntities({ location: middle, maxDistance: 10, excludeTypes: ["minecraft:player"] })) {
        const projectile = !judged.has(shot.id) && shot.getComponent("minecraft:projectile")
        if (!projectile || projectile.owner?.id === player.id) continue
        const speed = shot.getVelocity(), size = Math.hypot(speed.x, speed.y, speed.z)
        if (size < 0.25) continue // parada no chão
        const dir = { x: speed.x / size, y: speed.y / size, z: speed.z / size }, { x, y, z } = shot.location
        const ahead = (middle.x - x) * dir.x + (middle.y - y) * dir.y + (middle.z - z) * dir.z
        if (ahead < 0 || ahead > size * 2.5 + 0.5) continue
        if (Math.hypot(x + dir.x * ahead - middle.x, z + dir.z * ahead - middle.z) > 0.9 || Math.abs(y + dir.y * ahead - middle.y) > 1.4) continue
        judged.set(shot.id, now)
        if (!canDodge(player, dir) || Math.random() * 100 >= chanceOf(player)) continue
        const way = freeSide(player, dir)
        if (!way) continue
        sidestep(player, way)
        shot.teleport({ x: x - way.x * 1.1, y, z: z - way.z * 1.1 }, { keepVelocity: true })
    }
}

mc.system.runInterval(() => {
    for (const player of mc.world.getAllPlayers()) if (hasSharinganOn(player)) try { watch(player) } catch { } // a flecha pode sumir no meio
    if (mc.system.currentTick % 200 === 0) for (const [id, tick] of judged) if (mc.system.currentTick - tick > 200) judged.delete(id)
})
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => nextDodge.delete(playerId))
