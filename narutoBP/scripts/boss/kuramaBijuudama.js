import * as mc from "@minecraft/server"
import { addVec, bijuudamaExplosion, direction, effect, flatDirection, groundBelow, hurt, sound, victims } from "./common.js"
import { createBall } from "../jutsus/bijuudamaBall.js"
import { canDestroy, devastate } from "../jutsus/destruction.js"
import { tune } from "../ninja/loadBalance.js"
import { inSusanoo } from "../ninja/perfectSusanoo.js"

// O ataque especial da Kurama (kurama.js): ela junta a bijuudama acima da boca, a engole e a devolve num jato.
// Os tempos são os da animação animation.kurama.bijudama, em ticks: 4.5 s começa a carregar, 12 s engole, 15.1 s dispara.
const CHARGE = 90, SWALLOW = 240, GULP = 6, LOCK = 290, FIRE = 302, END = 360
export const BIJUUDAMA_TICKS = 392

export const SPECIAL = { beam: 30, blast: 60, below: 20, cooldown: 900, breaks: 1, camera: 1, flashes: 1, sky: 1 }
const toggle = key => [SPECIAL, key, { max: 1, integer: true }]
tune(["kurama_boss"], {
    bijuudama_beam_damage: [SPECIAL, "beam"], bijuudama_explosion_damage: [SPECIAL, "blast"],
    bijuudama_below_health_percent: [SPECIAL, "below", { max: 100 }], bijuudama_cooldown_seconds: [SPECIAL, "cooldown", { min: 5, max: 3600, x: 20 }],
    bijuudama_breaks_blocks: toggle("breaks"), bijuudama_cinematic_camera: toggle("camera"), bijuudama_impact_flashes: toggle("flashes"), bijuudama_red_sky: toggle("sky"),
})
const BEAM = { reach: 90, grow: 14, radius: 5, hitEvery: 10, sweep: 0.4, maxPitch: 20 } // sweep: graus por tick que o jato persegue o alvo
const SEEN_FROM = 110, FOG = "fox_kurama_bijudama"

// Onde a boca dela está em cada tick da animação: [tick, blocos à frente, blocos de altura]
const MOUTH = [[60, 4.8, 6], [80, -4.4, 21.4], [90, -5.8, 22.6], [105, -7.4, 23.6], [120, -7.9, 23.8], [200, -7.2, 23.8], [230, -6.3, 23.8], [240, -5.6, 23.5],
    [242, -3.9, 22.2], [244, -2.4, 19.5], [246, -2.3, 16.6], [250, -3.4, 13.6], [260, -1.7, 12.1], [280, -1.2, 11.6], [296, -1.6, 11.8], [300, -0.6, 11.5],
    [301, 3.8, 9.6], [302, 8.6, 6.4], [303, 11.5, 3.4], [304, 12.2, 2.6], [306, 12.6, 2.4], [310, 13.4, 2.5], [320, 14.5, 3.5], [340, 14.5, 3.5], [360, 14.3, 2.8], [372, 14.5, 4.9]]

//-----------------AUXILIARES------------------------//
const up = (pos, y) => ({ x: pos.x, y: pos.y + y, z: pos.z })
const ease = p => p * p * (3 - 2 * p)
const clamp = (value, min, max) => Math.max(min, Math.min(max, value))
const nearby = (boss, reach = SEEN_FROM) => boss.dimension.getPlayers({ location: boss.location, maxDistance: reach })

function mouthAt({ boss, dir }, t) {
    let i = MOUTH.findIndex(([tick]) => tick >= t)
    if (i < 0) i = MOUTH.length - 1
    const [t2, front2, high2] = MOUTH[i], [t1, front1, high1] = MOUTH[Math.max(0, i - 1)], p = t2 === t1 ? 1 : clamp((t - t1) / (t2 - t1), 0, 1)
    return up(addVec(boss.location, dir, front1 + (front2 - front1) * p), high1 + (high2 - high1) * p)
}
function quake(boss, strength, seconds) {
    try { boss.runCommand(`camerashake add @a[r=${SEEN_FROM}] ${Math.min(4, strength).toFixed(1)} ${seconds} positional`) } catch { }
}
// Quadro de impacto: a tela inteira numa cor só por um instante
function flash(boss, [red, green, blue], holdTime, fadeOutTime) {
    if (!SPECIAL.flashes) return
    for (const player of nearby(boss)) try { player.camera.fade({ fadeColor: { red, green, blue }, fadeTime: { fadeInTime: 0, holdTime, fadeOutTime } }) } catch { }
}
const rumble = (boss, name, volume, pitch) => { for (const player of nearby(boss)) try { player.playSound(name, { volume, pitch }) } catch { } }
const ringOn = (dim, name, center, radius, count, turn, size) => {
    for (let i = 0; i < count; i++) {
        const a = turn + i / count * Math.PI * 2
        effect(dim, name, addVec(center, { x: Math.cos(a) * radius, y: 0.3, z: Math.sin(a) * radius }), { tam: size })
    }
}

//-----------------CÉU E CÂMERA------------------------//
function paintSky(fight) {
    if (!SPECIAL.sky) return
    fight.sky ??= new Set()
    for (const player of nearby(fight.boss, 72)) {
        if (fight.sky.has(player)) continue
        fight.sky.add(player)
        try { player.runCommand(`fog @s push fox:nevoa_manto6 ${FOG}`) } catch { }
    }
}
function clearSky(fight) {
    for (const player of fight.sky ?? []) if (player.isValid()) try { player.runCommand(`fog @s remove ${FOG}`) } catch { }
    fight.sky = undefined
}
// a névoa fica salva no jogador: quem saiu no meio entra sem ela
mc.world.afterEvents.playerSpawn.subscribe(({ player }) => { try { player.runCommand(`fog @s remove ${FOG}`) } catch { } })

// A câmera corta para a frente dela, de baixo para cima, enquanto engole a esfera. Volta antes do disparo, a tempo de fugir
function cutToFace(fight) {
    const { boss, dir } = fight
    if (!SPECIAL.camera || fight.cut) return
    const side = { x: -dir.z, y: 0, z: dir.x }, place = addVec(addVec(boss.location, dir, 25), side, 9)
    const location = up(groundBelow(boss.dimension, up(place, 6)), 2.5)
    try { if (!boss.dimension.getBlock(location)?.isAir) return } catch { return }
    fight.cut = nearby(boss, 64).filter(player => !inSusanoo(player)) // o Susanoo perfeito já usa a câmera
    for (const player of fight.cut) try { player.camera.setCamera("minecraft:free", { location, facingLocation: mouthAt(fight, SWALLOW - 2) }) } catch { }
}
function followFace(fight, t) {
    const { boss, dir } = fight, side = { x: -dir.z, y: 0, z: dir.x }, place = addVec(addVec(boss.location, dir, 20), side, 7)
    const location = up(groundBelow(boss.dimension, up(place, 6)), 3.5)
    for (const player of fight.cut ?? []) if (player.isValid()) try {
        player.camera.setCamera("minecraft:free", { location, facingLocation: mouthAt(fight, t), easeOptions: { easeTime: 1.1, easeType: mc.EasingType.InOutSine } })
    } catch { }
}
function cutBack(fight) {
    for (const player of fight.cut ?? []) if (player.isValid()) try { player.camera.clear() } catch { }
    fight.cut = undefined
}

//-----------------JATO------------------------//
// São três partículas: o corpo do jato, o vento que corre em volta dele e as ondas de choque que ele abre no ar
const shapeOf = line => ({ dx: line.x, dy: line.y, dz: line.z })
/** Um tick do jato, da boca até size blocos adiante. Cada tufo dura uns 4 ticks, e o seguinte nasce antes de ele sumir */
function drawBeam(dim, { mouth, line, size }, thickness) {
    const shape = { ...shapeOf(line), comp: size, tam: thickness }
    effect(dim, "fox:bj_jato_corpo", mouth, shape)
    effect(dim, "fox:bj_jato_vento", mouth, shape)
}
/** radius: até onde o anel se abre, em blocos; speed: quanto ele avança junto do jato, em blocos por segundo */
const shockwave = (dim, pos, line, radius, speed, seconds) => effect(dim, "fox:bj_jato_onda", pos, { ...shapeOf(line), tam: radius, vel: speed, vida: seconds })

function crater(dim, pos, radius, depth) {
    if (!SPECIAL.breaks || !canDestroy(dim)) return
    const steps = devastate(dim, pos, radius, depth, 2), id = mc.system.runInterval(() => {
        try { if (steps.next().done) mc.system.clearRun(id) } catch { mc.system.clearRun(id) }
    })
}

function fire(fight, t) {
    const { boss, dir, target } = fight, dim = boss.dimension, mouth = mouthAt(fight, t), part = t - FIRE
    // mira na altura do alvo, sem dobrar o pescoço além do que a pose aceita
    let pitch = 2
    if (target?.isValid() && target.dimension.id === dim.id) {
        const aim = direction(mouth, up(target.location, 1))
        pitch = clamp(-Math.asin(aim.y) * 180 / Math.PI, -BEAM.maxPitch, BEAM.maxPitch / 2)
    }
    fight.pitch = part === 0 || fight.pitch === undefined ? pitch : fight.pitch + clamp(pitch - fight.pitch, -0.5, 0.5)
    const flat = Math.cos(fight.pitch * Math.PI / 180), line = { x: dir.x * flat, y: -Math.sin(fight.pitch * Math.PI / 180), z: dir.z * flat }
    const wall = dim.getBlockFromRay(mouth, line, { maxDistance: BEAM.reach, includePassableBlocks: false, includeLiquidBlocks: false })?.block.location
    const open = wall ? Math.hypot(wall.x + 0.5 - mouth.x, wall.y + 0.5 - mouth.y, wall.z + 0.5 - mouth.z) + 2 : BEAM.reach
    const size = Math.min(open, (part + 1) * BEAM.grow), tip = addVec(mouth, line, size), arrived = size >= open
    const thickness = part < 4 ? 2 + part * 1.4 : BEAM.radius + Math.sin(t * 1.3) * 0.5
    fight.path = { mouth, line, size }
    drawBeam(dim, fight.path, thickness)
    if (part === 0) for (const [radius, speed] of [[30, 6], [22, 30], [15, 70]]) shockwave(dim, mouth, line, radius, speed, 0.9) // o estouro na boca
    else if (part % 5 === 0) shockwave(dim, mouth, line, 13, 75, 0.7)
    if (arrived && part % 5 === 0) {
        shockwave(dim, addVec(tip, line, -2), line, 18, 0, 0.5)
        sound(dim, "random.explode", tip, 5, 0.6)
    }
    if (wall && arrived && part % 12 === 6) crater(dim, { x: wall.x, y: wall.y, z: wall.z }, 6, 3)
    if (part % 8 === 0) quake(boss, 3.2, 0.6)
    if (part % 10 === 0) rumble(boss, "mob.warden.sonic_boom", 1, 0.5 + part / 200)

    if (part % BEAM.hitEvery) return
    for (const victim of victims(boss, addVec(mouth, line, size / 2), size / 2 + BEAM.radius + 2)) {
        const middle = up(victim.location, 1), v = addVec(middle, mouth, -1), along = clamp(v.x * line.x + v.y * line.y + v.z * line.z, 0, size)
        const near = addVec(mouth, line, along)
        if (Math.hypot(middle.x - near.x, middle.y - near.y, middle.z - near.z) <= BEAM.radius + 0.8) hurt(boss, victim, SPECIAL.beam, line, 2.4, 0.35)
    }
}

// O caminho inteiro do jato vai pelos ares, de perto dela até a ponta, e termina numa explosão só
function detonate(fight) {
    const { boss, path } = fight, dim = boss.dimension, { mouth, line, size } = path, count = Math.max(0, Math.floor((size - 14) / 11))
    for (let i = 0; i < count; i++) mc.system.runTimeout(() => {
        if (!boss.isValid()) return
        const pos = groundBelow(dim, addVec(mouth, line, 10 + i * 11)), high = up(pos, 2.5)
        for (const [name, tam] of [["ex_esfera", 7], ["bj_domo", 8], ["bj_raios", 9]]) effect(dim, `fox:${name}`, high, { tam })
        effect(dim, "fox:bj_chao", pos, { tam: 9 })
        effect(dim, "fox:bj_fumaca", pos, { tam: 7 })
        effect(dim, "fox:bj_pedras", pos, { tam: 8 })
        sound(dim, "random.explode", pos, 6, 0.55 + i * 0.05)
        quake(boss, 2, 0.4)
        crater(dim, pos, 5, 2.5)
        for (const victim of victims(boss, high, 7)) hurt(boss, victim, Math.round(SPECIAL.blast * 0.4), flatDirection(pos, victim.location), 1.6, 0.8)
    }, 4 + i * 3)
    mc.system.runTimeout(() => {
        if (!boss.isValid()) return
        const end = addVec(mouth, line, size), ground = groundBelow(dim, end)
        bijuudamaExplosion(boss, end, 20, SPECIAL.blast)
        effect(dim, "fox:ex_onda", up(ground, 0.5), { tam: 26 })
        quake(boss, 4, 2)
        crater(dim, ground, 13, 6)
    }, 8 + count * 3)
}

//-----------------O ATAQUE, TICK A TICK------------------------//
/** turn(graus): vira o corpo dela para o alvo, no máximo isso por tick */
export function bijuudamaStep(fight, t, turn) {
    const { boss } = fight, dim = boss.dimension, base = boss.location, set = (value) => boss.setProperty("fox:carga", clamp(value, 0, 1))
    if (t < LOCK) turn(t < SWALLOW ? 3 : 2)
    else turn(t >= FIRE && t < END ? BEAM.sweep : 0) // a partir daqui a direção está dada: é hora de sair da frente

    if (t === 0) {
        rumble(boss, "mob.enderdragon.growl", 1, 0.45)
        sound(dim, "mob.ravager.roar", base, 6, 0.45)
    }
    if (t === 50) { // as patas cravam no chão e o chakra empurra quem estiver colado nela
        effect(dim, "fox:ku_onda", up(base, 0.4), { vel: 32, vida: 0.9 })
        ringOn(dim, "fox:te_poeira", base, 9, 12, 0, 4)
        quake(boss, 2, 0.8)
        sound(dim, "random.explode", base, 4, 0.5)
        for (const victim of victims(boss, base, 18)) hurt(boss, victim, 4, flatDirection(base, victim.location), 3.2, 0.5, true)
    }
    if (t < CHARGE) return

    if (t < SWALLOW) { // a esfera cresce acima da boca
        const part = (t - CHARGE) / (SWALLOW - CHARGE), radius = 0.5 + ease(part) * 5.5, center = up(mouthAt(fight, t), 1.2 + radius)
        fight.ball ??= createBall(dim)
        fight.ball.show(center, radius * (1 + Math.sin(t * 0.9) * 0.04))
        if (t % 10 === 0) paintSky(fight)
        if (t % 4 === 0) set(part * 0.3)
        if (t % 2 === 0) effect(dim, "fox:bj_sugar", center, { tam: 2 + radius * 0.9 })
        if (t % 10 === 0) effect(dim, "fox:bj_puxo", center, { tam: 6 + radius * 2.4 })
        if (t % 14 === 7) effect(dim, "fox:bj_redemoinho", center, { tam: 4 + radius * 1.6 })
        if (t % 6 === 0) {
            effect(dim, "fox:bj_levita", base, { tam: 10 + part * 14 }) // pedras soltas sobem do chão
            effect(dim, "fox:ku_aura", base, { tam: 1 + part * 1.6 })
        }
        if (part > 0.35 && t % 5 === 0) effect(dim, "fox:bj_arco", center, { tam: radius * 1.5 })
        if (t % 25 === 15) { // cada pulso varre o chão
            effect(dim, "fox:ku_onda", up(base, 0.4), { vel: 24 + part * 20, vida: 0.9 })
            ringOn(dim, "fox:te_poeira", base, 8 + part * 8, 10, t, 2.5 + part * 2)
            effect(dim, "fox:bj_anel", center, { tam: radius * 2 })
            sound(dim, "mob.warden.heartbeat", base, 6, 0.5 + part * 0.5)
            quake(boss, 0.5 + part * 1.6, 1)
        }
        if (t === CHARGE || t === CHARGE + 75) rumble(boss, "mob.warden.sonic_charge", 1, 0.45)
        if (t === SWALLOW - 6) cutToFace(fight)
        return
    }

    if (t < SWALLOW + GULP) { // engole: a esfera é esmagada para dentro da boca
        const part = (t - SWALLOW) / GULP, radius = 6 * (1 - part) + 0.8
        fight.ball?.show(up(mouthAt(fight, t), (1.2 + radius) * (1 - part)), radius)
        if (t === SWALLOW) {
            effect(dim, "fox:bj_aperto", mouthAt(fight, t), { tam: 9 })
            rumble(boss, "mob.enderdragon.flap", 1, 0.5)
        }
        return
    }
    if (t === SWALLOW + GULP) {
        fight.ball?.remove()
        fight.ball = undefined
        flash(boss, [0, 0, 0], 0.1, 0.35)
        const mouth = mouthAt(fight, t)
        effect(dim, "fox:bj_engole", mouth, { tam: 9 })
        effect(dim, "fox:ku_onda", up(base, 0.4), { vel: 40, vida: 0.9 })
        ringOn(dim, "fox:te_pedras", base, 7, 8, 0, 3)
        rumble(boss, "mob.warden.sonic_boom", 1, 0.35)
        quake(boss, 3, 0.6)
        followFace(fight, 270)
    }
    if (t < FIRE) { // a energia comprimida brilha por dentro e vaza em vapor
        const part = (t - SWALLOW) / (FIRE - SWALLOW), mouth = mouthAt(fight, t)
        if (t % 2 === 0) {
            set(0.35 + part * 0.65)
            effect(dim, "fox:bj_vapor", mouth)
            effect(dim, "fox:bj_levita", base, { tam: 16 })
        }
        if (t % 6 === 0) {
            quake(boss, 0.6 + part * 2, 0.4)
            sound(dim, "mob.warden.heartbeat", base, 6, 0.8 + part)
            effect(dim, "fox:bj_arco", mouth, { tam: 3 + part * 3 })
        }
        if (t === 280) cutBack(fight)
        if (t >= LOCK) effect(dim, "fox:bj_aperto", mouth, { tam: 5 })
        if (t === LOCK) rumble(boss, "mob.warden.sonic_charge", 1, 1.3)
        if (t === FIRE - 3) flash(boss, [0, 0, 0], 0.1, 0)
        return
    }
    if (t === FIRE) {
        flash(boss, [1, 0.94, 1], 0.12, 0.6)
        for (const name of ["random.explode", "ambient.weather.thunder", "mob.enderdragon.growl"]) rumble(boss, name, 1, 0.5)
        quake(boss, 4, 1.5)
        // embaixo dela o jato não passa, mas o estouro da boca sim
        for (const victim of victims(boss, base, 13)) hurt(boss, victim, SPECIAL.beam, flatDirection(base, victim.location), 3.5, 0.6)
    }
    if (t < END) {
        if (t % 4 === 0) set(1 - (t - FIRE) / (END - FIRE) * 0.6)
        return fire(fight, t)
    }
    if (t === END && fight.path) detonate(fight)
    if (t < END + 6 && fight.path) drawBeam(dim, { ...fight.path, mouth: mouthAt(fight, t) }, BEAM.radius * (1 - (t - END) / 6)) // o jato afina até sumir
    if (t === END + 7) endBijuudama(fight)
    if (t > END + 7 && t % 3 === 0) effect(dim, "fox:bj_vapor", mouthAt(fight, t)) // a boca ainda fumega
}

/** Apaga tudo o que o ataque deixou ligado. Pode ser chamado a qualquer momento, e de novo */
export function endBijuudama(fight) {
    fight.ball?.remove()
    fight.ball = fight.path = fight.pitch = undefined
    cutBack(fight)
    clearSky(fight)
    if (fight.boss.isValid()) fight.boss.setProperty("fox:carga", 0)
}
