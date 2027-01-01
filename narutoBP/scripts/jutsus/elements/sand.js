import * as mc from "@minecraft/server"
import { addVec, aimedTarget, aimPoint, canHurt, damageOf, distanceBetween, effect, force, frontOf, groundAt, hurt, grabStopped, mountOf, normalize, overpower, priceAgainst, register, shakeCamera, sound, spendMore, startUseCooldown, targetsIn, up, yawOf } from "./base.js"
import { STRIKE, GONE, between, burst, crumble, gatherSand, phase, removeLater, sandRing, spawnSand } from "./sandWave.js"
import { chakraLeft, rechargeBlocked } from "../../chakra.js"
import { isHidden } from "../../ninja/intangible.js"
import { inSusanoo } from "../../ninja/perfectSusanoo.js"
import { inShukaku } from "../../ninja/shukakuBody.js"
import { blockHit, isShielded, lowerShield, raiseShield } from "../../ninja/shield.js"
import { heightOf, holdStill, isHeld, widthOf } from "../../ninja/strength.js"
import { fail, msg, t as text } from "../../ninja/text.js"

// Areia do Shukaku: só para o jinchuuriki dele (ninja/jinchuuriki.js).
const pitchOf = dir => Math.asin(Math.max(-1, Math.min(1, dir.y))) * 180 / Math.PI
const flat = (a, b) => normalize({ x: b.x - a.x, y: 0, z: b.z - a.z })

// Usar de novo enquanto o jutsu dura faz a segunda parte dele. O botão segurado repete o uso: só o aperto novo conta
function secondUse(running) {
    return player => {
        const state = running.get(player.id)
        if (!state || isHidden(player)) return false
        const repeated = mc.system.currentTick - state.lastUse < 8
        state.lastUse = mc.system.currentTick
        if (!repeated) state.again = true
        return true
    }
}
const begin = (running, player) => {
    const state = { again: false, lastUse: mc.system.currentTick }
    running.set(player.id, state)
    return state
}
const end = (running, { id }, state) => { if (running.get(id) === state) running.delete(id) }

//-----------------SABAKU KYUU E SABAKU SOUSOU: O CAIXÃO------------------------//
const COFFIN = { grab: 2, crush: 16, ticks: 100, reach: 30 }
const coffins = new Map()
register({
    item: "areia_caixao",
    settings: { grab_damage: [COFFIN, "grab"], crush_damage: [COFFIN, "crush"], hold_duration_seconds: [COFFIN, "ticks", { min: 0.5, max: 60, x: 20 }], range: [COFFIN, "reach", { min: 2, max: 64 }] },
    cost: 60, cooldown: 16, ownCooldown: true, gesture: "estender",
    takeOver: secondUse(coffins),
    prepare(player) {
        const target = aimedTarget(player, COFFIN.reach, 3)
        if (!target) return fail("aim_target", COFFIN.reach)
        const { extra, error } = priceAgainst(player, this.cost, target)
        return error ? { error } : { target, extra }
    },
    *execute(player, { target, extra }) {
        if (extra) spendMore(player, extra)
        const state = begin(coffins, player), dim = player.dimension
        let coffin, broken = false
        try {
            // a areia corre pelo chão até os pés do alvo
            const from = addVec(player.location, frontOf(player), 1.2), steps = Math.max(3, Math.min(9, Math.round(distanceBetween(from, target.location) / 3)))
            sound(dim, "dig.sand", from, 2, 0.6)
            for (let i = 0; i <= steps; i++) {
                if (!target.isValid()) return
                const p = addVec(from, addVec(target.location, from, -1), i / steps), ground = { ...p, y: groundAt(dim, p) ?? p.y }
                burst(dim, up(ground, 0.15), 1, [["rastro_nuvem", 2.2], ["coroa", 0.45], ["rastro", 2.4], ["sobe", 0.8]])
                if (i % 2 === 0) sound(dim, "dig.sand", ground, 1.5, 0.7)
                yield 1
            }
            if (!target.isValid() || target.dimension.id !== dim.id || grabStopped(player, target, COFFIN.grab + COFFIN.crush)) return
            const spot = { ...target.location }, size = Math.max(0.55, heightOf(target) / 2, widthOf(target) / 1.25), middle = up(spot, size)
            if (blockHit(target, damageOf(player, COFFIN.grab), player)) { // o domo ou o escudo dele aguenta: a areia só escorre
                burst(dim, up(spot, 0.3), size, [["coroa", 1.2], ["graos", 1.5], ["nuvem", 1.2]])
                sound(dim, "dig.sand", spot, 3, 0.8)
                return
            }
            coffin = spawnSand(dim, "caixao", spot, size, yawOf(flat(spot, player.location)))
            burst(dim, up(spot, 0.2), size, [["coroa", 1.1], ["poeira", 1.4], ["torroes", 0.8]])
            sound(dim, "dig.sand", spot, 4, 0.45)
            sound(dim, "mob.warden.dig", spot, 1.6, 1.2)
            shakeCamera(player, 0.3, 0.4)
            hurt(player, target, COFFIN.grab)
            for (let t = 0; t < COFFIN.ticks; t++) {
                if (!target.isValid() || !coffin.isValid() || player.dimension.id !== dim.id || target.dimension.id !== dim.id || isHidden(target)) return
                holdStill(target, spot)
                if (t < 14 && t % 3 === 0) burst(dim, spot, size, [["vortice", 1.15], ["vortice_nuvem", 1.1]])
                if (t % 7 === 0) burst(dim, up(spot, 0.1), size, [["sobe", 1.2], ["rastro", 0.8]])
                if (t % 11 === 5) effect(dim, "fox:ar_cortina", up(spot, size * 1.9), size)
                if (t % 25 === 0) sound(dim, "dig.sand", spot, 1.2, 0.55)
                if (t % 20 === 0) player.onScreenDisplay.setActionBar(msg("§6", text("sand.crush_ready", Math.ceil((COFFIN.ticks - t) / 20))))
                if (state.again && t >= 12) { // espera o caixão fechar
                    broken = true
                    break
                }
                yield 1
            }
            if (!broken) return
            // Sabaku Sousou: aperta por um instante, e tudo estoura para fora
            player.playAnimation("animation.jutsu.estender", { blendOutTime: 0.2 })
            phase(coffin, STRIKE)
            burst(dim, middle, size, [["suga", 2], ["suga_nuvem", 1.7]])
            sound(dim, "mob.irongolem.crack", spot, 2.5, 0.5)
            for (let t = 0; t < 5; t++) {
                if (target.isValid()) holdStill(target, spot)
                yield 1
            }
            burst(dim, middle, size, [["fitas", 1.7], ["graos", 2.2], ["torroes", 1.7], ["nuvem", 2]])
            burst(dim, up(spot, 0.2), size, [["jorro", 2.4], ["onda", 3.4], ["anel", 3.4], ["coroa", 1.5], ["poeira", 1.8]])
            sound(dim, "random.explode", spot, 2, 0.75)
            sound(dim, "dig.sand", spot, 4, 0.4)
            shakeCamera(player, 1.1, 0.4)
            if (target.isValid()) hurt(player, target, COFFIN.crush)
            yield 2
            coffin.remove()
            yield 10
            effect(dim, "fox:ar_poeira", spot, size * 1.6)
        } finally {
            end(coffins, player, state)
            if (coffin?.isValid()) crumble([coffin], 13)
        }
    },
})

//-----------------SUNA NO TATE: O ESCUDO QUE SE MOVE SOZINHO------------------------//
// hitChakra: por golpe; damageChakra: por ponto de dano que ele teria tirado. up: ticks que cada parede fica de pé depois do último golpe
const SHIELD = { perSecond: 6, hitChakra: 5, damageChakra: 3, up: 16 }
const shields = new Map()
register({
    item: "areia_escudo",
    settings: { chakra_per_second: [SHIELD, "perSecond"], chakra_per_blocked_hit: [SHIELD, "hitChakra"], chakra_per_blocked_damage: [SHIELD, "damageChakra"] },
    cost: 20, cooldown: 10, ownCooldown: true, gesture: "chao",
    takeOver: secondUse(shields),
    prepare: player => inSusanoo(player) ? fail("dome_susanoo") : {},
    *execute(player) {
        const state = begin(shields, player), { id } = player, walls = [] // { sand, yaw, until }
        let bill = 0, dim = player.dimension, last = -100
        // de onde veio: de quem bateu ou, se o jogo não disse, do projétil ou do inimigo mais perto
        const originOf = attacker => {
            if (attacker?.isValid?.()) return attacker.location
            const near = player.dimension.getEntities({ location: player.location, maxDistance: 8 })
                .filter(e => e.id !== id && (e.hasComponent("minecraft:projectile") || canHurt(e, player)))
                .sort((a, b) => distanceBetween(a.location, player.location) - distanceBetween(b.location, player.location))[0]
            return near?.location ?? addVec(player.location, frontOf(player))
        }
        const raise = (origin, strength) => {
            const yaw = yawOf(flat(player.location, origin)), now = mc.system.currentTick
            const near = walls.find(wall => Math.abs(((wall.yaw - yaw + 540) % 360 + 360) % 360 - 180) < 45 && wall.until > now && wall.sand.isValid())
            const wallAt = up(addVec(player.location, flat(player.location, origin), 1.35), 0.9)
            if (near) near.until = now + SHIELD.up
            else if (walls.length < 4) {
                walls.push({ sand: spawnSand(player.dimension, "escudo", player.location, 1.08, yaw), yaw, until: now + SHIELD.up })
                burst(player.dimension, up(wallAt, -0.8), 1, [["coroa", 0.9], ["rastro_nuvem", 1.6]])
                sound(player.dimension, "dig.sand", wallAt, 3, 0.7)
            }
            if (!strength || now - last < 3) return
            last = now
            burst(player.dimension, wallAt, 0.6 + Math.min(1.6, strength / 14), [["graos", 1], ["nuvem", 0.8], ["fitas", 0.6]])
            sound(player.dimension, "dig.sand", wallAt, 4, 0.5)
            sound(player.dimension, "mob.irongolem.hit", wallAt, 0.7, 0.7)
        }
        const onHit = (damage, attacker) => {
            bill += SHIELD.hitChakra + damage * SHIELD.damageChakra
            raise(originOf(attacker), Math.max(3, damage))
        }
        try {
            raiseShield(player, onHit)
            burst(dim, up(player.location, 0.2), 1, [["onda", 3], ["coroa", 1.6], ["vortice", 1.5], ["vortice_nuvem", 1.3]])
            sound(dim, "dig.sand", player.location, 3, 0.5)
            sound(dim, "mob.warden.dig", player.location, 1, 1.4)
            for (let t = 0; !state.again; t++) {
                if (inSusanoo(player) || inShukaku(player)) return
                if (dim.id !== player.dimension.id) dim = player.dimension
                rechargeBlocked.add(id) // agachado o chakra volta depressa demais: o escudo não acabaria nunca
                if (!isShielded(player)) raiseShield(player, onHit) // o domo do Mokuton tinha tomado o lugar dele
                spendMore(player, SHIELD.perSecond / 20 + bill)
                bill = 0
                if (chakraLeft(player) <= 0) {
                    player.onScreenDisplay.setActionBar(msg("§c", text("sand.shield_broke")))
                    return
                }
                const feet = player.location, now = mc.system.currentTick
                if (t % 5 === 0) effect(dim, "fox:ar_rodeia", up(feet, 0.05), 1.15)
                if (t % 8 === 0) effect(dim, "fox:ar_rodeia_nuvem", up(feet, 0.05), 1.15)
                if (t % 40 === 20) player.onScreenDisplay.setActionBar(msg("§6", text("sand.shield_on")))
                // o que vem voando: a parede sobe antes de ele chegar
                if (t % 2 === 0) for (const shot of dim.getEntities({ location: up(feet, 1), maxDistance: 7 })) {
                    if (!shot.hasComponent("minecraft:projectile")) continue
                    const v = shot.getVelocity(), toMe = addVec(up(feet, 1), shot.location, -1)
                    if (v.x * toMe.x + v.y * toMe.y + v.z * toMe.z > 0.3 * Math.hypot(toMe.x, toMe.y, toMe.z)) raise(shot.location, 0)
                }
                for (let i = walls.length - 1; i >= 0; i--) {
                    const { sand, yaw, until } = walls[i]
                    if (!sand.isValid()) walls.splice(i, 1)
                    else if (now >= until) {
                        crumble([sand], 9)
                        effect(dim, "fox:ar_poeira", addVec(feet, normalize(addVec(sand.location, feet, -1)), 0.5), 0.9)
                        walls.splice(i, 1)
                    } else sand.teleport(feet, { dimension: dim, rotation: { x: 0, y: yaw } })
                }
                yield 1
            }
        } finally {
            end(shields, player, state)
            rechargeBlocked.delete(id)
            lowerShield(player, onHit)
            crumble(walls.map(({ sand }) => sand), 9)
            startUseCooldown(player, "areia_escudo", this.cooldown)
            if (player.isValid()) {
                burst(player.dimension, up(player.location, 0.2), 1, [["onda", 2], ["poeira", 1.4]])
                sound(player.dimension, "dig.sand", player.location, 2, 0.8)
            }
        }
    },
})

//-----------------SUNA SHIGURE: A CHUVA DE AREIA------------------------//
const RAIN = { damage: 2, radius: 6, clumps: 36, hit: 2, ticks: 70, reach: 45, height: 15 }
register({
    item: "areia_chuva",
    settings: {
        damage_per_clump: [RAIN, "damage"], clumps: [RAIN, "clumps", { min: 1, max: 60, integer: true }], area_radius: [RAIN, "radius", { min: 1, max: 20 }],
        clump_radius: [RAIN, "hit", { min: 0.5, max: 10 }], duration_seconds: [RAIN, "ticks", { min: 0.5, max: 30, x: 20 }], range: [RAIN, "reach", { min: 2, max: 100 }],
    },
    cost: 55, cooldown: 14, gesture: "invocar",
    *execute(player) {
        const dim = player.dimension, aim = aimPoint(player, RAIN.reach), center = { ...aim, y: groundAt(dim, aim, 3, 40) ?? aim.y }
        // debaixo de um teto, a nuvem fica logo abaixo dele
        const roof = dim.getBlockFromRay(up(center, 1), { x: 0, y: 1, z: 0 }, { maxDistance: RAIN.height, includePassableBlocks: false })
        const height = roof ? Math.max(3, roof.block.location.y - center.y - 1) : RAIN.height, sky = up(center, height)
        const clumps = [] // { sand, pos, speed, wait, size }
        let left = RAIN.clumps
        try {
            // a areia sobe do chão e se junta lá em cima
            sound(dim, "dig.sand", player.location, 2, 0.6)
            sound(dim, "mob.warden.sonic_charge", center, 1.5, 0.6)
            for (let t = 0; t < 20; t++) {
                if (t % 4 === 0) {
                    burst(dim, sky, RAIN.radius, [["ceu", 1.05], ["ceu_graos", 1]])
                    const a = Math.random() * Math.PI * 2, from = addVec(center, { x: Math.cos(a), y: 0.02, z: Math.sin(a) }, RAIN.radius * 1.1), dir = normalize(addVec(sky, from, -1))
                    effect(dim, "fox:ar_fluxo", from, distanceBetween(from, sky), dir)
                    effect(dim, "fox:ar_fluxo_nuvem", from, distanceBetween(from, sky), dir)
                    effect(dim, "fox:ar_sobe", center, RAIN.radius * 0.8)
                }
                yield 1
            }
            const every = RAIN.ticks / RAIN.clumps
            for (let t = 0; left > 0 || clumps.length; t++) {
                if (left > 0 && t % 6 === 0) burst(dim, sky, RAIN.radius, [["ceu", 1.05], ["ceu_graos", 0.8]])
                if (left > 0 && t % 5 === 0) effect(dim, "fox:ar_chuva", up(sky, -height * 0.4), RAIN.radius * 0.8)
                while (left > 0 && t >= (RAIN.clumps - left) * every) {
                    left--
                    const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * RAIN.radius, pos = addVec(sky, { x: Math.cos(a) * r, y: between(-0.6, 0.6), z: Math.sin(a) * r }), size = between(1.1, 2)
                    const sand = spawnSand(dim, "torrao", pos, size, Math.random() * 360)
                    sand.setProperty("fox:inclinacao", -88)
                    clumps.push({ sand, pos, speed: 0, wait: 5, size, dx: 0, dz: 0 })
                    effect(dim, "fox:ar_suga", pos, 1.3 * size)
                }
                for (let i = clumps.length - 1; i >= 0; i--) if (fall(player, dim, clumps[i], center)) clumps.splice(i, 1)
                yield 1
            }
        } finally {
            for (const { sand } of clumps) if (sand.isValid()) sand.remove()
        }
    },
})

// Um passo da queda de um torrão, puxado de leve para quem está embaixo. true quando ele acaba
function fall(player, dim, clump, center) {
    const { sand, size } = clump
    if (!sand.isValid()) return true
    if (clump.wait-- > 0) return false
    if (clump.speed === 0) sound(dim, "mob.phantom.swoop", clump.pos, 0.8, between(0.7, 0.95))
    clump.speed = Math.min(1.5, clump.speed + 0.16)
    if (clump.speed < 0.4) clump.target = targetsIn(player, dim, { ...clump.pos, y: center.y + 1 }, RAIN.radius * 0.6).sort((a, b) => Math.hypot(a.location.x - clump.pos.x, a.location.z - clump.pos.z) - Math.hypot(b.location.x - clump.pos.x, b.location.z - clump.pos.z))[0]
    if (clump.target?.isValid()) {
        const dx = clump.target.location.x - clump.pos.x, dz = clump.target.location.z - clump.pos.z, far = Math.hypot(dx, dz) || 1, pull = Math.min(0.17, far)
        clump.dx = dx / far * pull
        clump.dz = dz / far * pull
    }
    const step = { x: clump.dx, y: -clump.speed, z: clump.dz }, dir = normalize(step), size3 = Math.hypot(step.x, step.y, step.z)
    const wall = dim.getBlockFromRay(clump.pos, dir, { maxDistance: size3 + 0.3, includePassableBlocks: false })
    const next = addVec(clump.pos, step), hits = targetsIn(player, dim, next, 0.6 + size * 0.3)
    if (!wall && !hits.length && next.y > center.y - 12) {
        clump.pos = next
        sand.teleport(next, { rotation: { x: 0, y: yawOf(dir) } })
        sand.setProperty("fox:inclinacao", Math.max(-90, Math.min(90, pitchOf(dir))))
        effect(dim, "fox:ar_rastro_nuvem", up(next, 0.8), size * 0.8)
        effect(dim, "fox:ar_rastro", up(next, 0.5), size * 0.6)
        return false
    }
    sand.remove()
    const spot = wall ? { ...next, y: Math.max(next.y, wall.block.location.y + 1.05) } : next
    burst(dim, spot, size, [["jorro", 1.7], ["coroa", 0.9], ["graos", 0.9], ["torroes", 0.7], ["onda", 1.2]])
    sound(dim, "dig.sand", spot, 2, between(0.5, 0.75))
    sound(dim, "random.explode", spot, 0.5, between(1.3, 1.6))
    for (const target of targetsIn(player, dim, spot, RAIN.hit)) hurt(player, target, RAIN.damage)
    return true
}

//-----------------RYUUSA BAKURYUU E SABAKU TAISOU: A ONDA E O FUNERAL------------------------//
// width: metade da largura, em trechos de 2,8 blocos
const WAVE = { damage: 8, funeral: 22, reach: 28, speed: 0.55, side: 3, buryTicks: 90 }
const SECTION = 2.8
const waves = new Map()
register({
    item: "areia_onda",
    settings: {
        wave_damage: [WAVE, "damage"], funeral_damage: [WAVE, "funeral"], range: [WAVE, "reach", { min: 4, max: 80 }], speed: [WAVE, "speed", { min: 0.1, max: 2 }],
        sections_on_each_side: [WAVE, "side", { min: 0, max: 7, integer: true }], buried_duration_seconds: [WAVE, "buryTicks", { min: 1, max: 60, x: 20 }],
    },
    cost: 110, cooldown: 30, ownCooldown: true, gesture: "chao",
    takeOver: secondUse(waves),
    *execute(player) {
        const state = begin(waves, player), dim = player.dimension, front = frontOf(player), side = { x: -front.z, y: 0, z: front.x }, yaw = yawOf(front), start = { ...player.location }
        /** @type {{ sand: mc.Entity, shift: number, back: number, y: number, turn: number, on: boolean }[]} */
        const sections = []
        const dunes = [], buried = new Map() // id do alvo -> { target, spot, mound }
        const touched = new Set()
        const holdBuried = () => {
            for (const { target, spot } of buried.values()) if (target.isValid() && target.dimension.id === dim.id && !isHidden(target)) holdStill(target, spot)
        }
        const crash = section => { // bateu numa parede, ou chegou ao fim
            section.on = false
            phase(section.sand, STRIKE)
            removeLater([section.sand], 14)
            burst(dim, up(section.sand.location, 0.4), 1.8, [["nuvem", 1.3], ["graos", 1.2], ["torroes", 1]])
        }
        try {
            sound(dim, "mob.warden.dig", start, 2.5, 0.6)
            for (let t = 0; t < 8; t++) { // o chão se junta aos pés de quem usa
                burst(dim, up(addVec(start, front, 2), 0.1), WAVE.side + 1, [["sobe", 1.2]])
                if (t % 3 === 0) burst(dim, up(addVec(start, front, 2), 0.1), WAVE.side + 1, [["poeira", 0.7]])
                yield 1
            }
            for (let i = -WAVE.side; i <= WAVE.side; i++) { // as pontas ficam um pouco para trás e mais baixas
                const shift = i * SECTION, back = Math.abs(i) * 0.5, p = addVec(addVec(start, front, 2.4 - back), side, shift), y = groundAt(dim, p, 4, 6) ?? start.y
                const turn = yaw + between(-7, 7), sand = spawnSand(dim, "onda", { ...p, y }, 1.14 - Math.abs(i) * 0.09 + between(-0.05, 0.05), turn)
                sand.setProperty("fox:variante", i + WAVE.side)
                sections.push({ sand, shift, back, y, turn, on: true })
                burst(dim, { ...p, y: y + 0.2 }, 1.6, [["jorro", 1.8], ["torroes", 0.7]])
            }
            sound(dim, "dig.sand", start, 5, 0.4)
            sound(dim, "random.explode", start, 1.6, 0.5)
            shakeCamera(player, 0.8, 0.8)
            yield 9
            let far = 0
            for (let t = 0; far < WAVE.reach && sections.some(({ on }) => on); t++) {
                far += WAVE.speed * Math.min(1, 0.35 + t / 12) // ganha velocidade
                for (const section of sections) {
                    if (!section.on) continue
                    if (!section.sand.isValid()) {
                        section.on = false
                        continue
                    }
                    const p = addVec(addVec(start, front, 2.4 - section.back + far), side, section.shift), ground = groundAt(dim, { ...p, y: section.y }, 4, 7)
                    if (ground === undefined || ground - section.y > 3.2) { // parede alta demais, ou um buraco sem fundo
                        crash(section)
                        continue
                    }
                    section.y += Math.max(-0.7, Math.min(0.9, ground - section.y)) // sobe e desce sem dar trancos
                    section.sand.teleport({ ...p, y: section.y }, { rotation: { x: 0, y: section.turn } })
                    const k = Math.round(section.shift / SECTION) + WAVE.side
                    // espuma de areia que anda com ela: embaixo, empurrada; em cima, caindo da crista
                    const foam = (name, ahead, height, speed, lift, scale) => effect(dim, `fox:ar_${name}`, up(addVec({ ...p, y: section.y }, front, ahead), height), scale, { x: front.x * speed, y: lift, z: front.z * speed })
                    const pace = WAVE.speed * 20
                    if ((t + k) % 2 === 0) foam("espuma", 3, 0.5, pace * 1.12, 1.2, 1.9)
                    if ((t + k) % 3 === 0) foam("espuma_graos", 3.2, 0.8, pace * 1.25, 4.5, 1.9)
                    if ((t + k) % 3 === 1) foam("espuma", 1.3, 5.7, pace * 1.1, 0, 1.7)
                    if ((t + k) % 4 === 2) foam("espuma_graos", 2, 5.6, pace * 1.3, 0.5, 2)
                    if ((t + k) % 5 === 3) burst(dim, up(addVec({ ...p, y: section.y }, front, 2.6), 5.6), 1.6, [["cortina", 1.9]])
                    if ((t + k * 3) % 9 === 5) burst(dim, addVec({ ...p, y: section.y + 0.2 }, front, -3), 2, [["poeira", 1]])
                    // as marcas que ela deixa no chão
                    if (dunes.length < 24 && (t + k * 5) % 14 === 8) dunes.push(spawnSand(dim, "duna", addVec({ ...p, y: section.y }, front, -2.6), between(0.9, 1.35), Math.random() * 360))
                    for (const target of targetsIn(player, dim, up(addVec({ ...p, y: section.y }, front, 1), 1.6), 2.7)) {
                        if (touched.has(target.id)) continue
                        touched.add(target.id)
                        if (grabStopped(player, target, WAVE.damage)) return
                        hurt(player, target, WAVE.damage)
                        if (isShielded(target) || !target.isValid() || !overpower(player, target)) {
                            burst(dim, up(target.location, 1), 1.2, [["graos", 1], ["nuvem", 1]])
                            continue
                        }
                        const at = target.location, floor = groundAt(dim, at, 2, 12) ?? at.y, spot = { x: at.x, y: floor, z: at.z }
                        const size = Math.max(0.8, heightOf(target) / 1.75, widthOf(target) / 1.5)
                        buried.set(target.id, { target, spot, size, mound: spawnSand(dim, "monte", spot, size, Math.random() * 360) })
                        burst(dim, up(spot, 0.3), size, [["jorro", 1.6], ["torroes", 1], ["nuvem", 1.2]])
                        sound(dim, "dig.sand", spot, 3, 0.5)
                    }
                }
                holdBuried()
                if (t % 8 === 0) {
                    const at = addVec(start, front, far + 2)
                    sound(dim, "dig.sand", at, 5, between(0.38, 0.5))
                    sound(dim, "random.explode", at, 0.7, 0.4)
                    try { player.runCommand(`execute positioned ${at.x.toFixed(1)} ${at.y.toFixed(1)} ${at.z.toFixed(1)} run camerashake add @a[r=18] 0.25 0.5 positional`) } catch { }
                }
                yield 1
            }
            for (const section of sections) if (section.on) crash(section)
            sound(dim, "random.explode", addVec(start, front, far), 1.6, 0.5)
            if (!buried.size) return
            // Sabaku Taisou: a mão no chão, e tudo o que está embaixo da areia é esmagado
            state.again = false
            for (let t = 0; t < WAVE.buryTicks && !state.again; t++) {
                if (player.dimension.id !== dim.id || ![...buried.values()].some(({ target }) => target.isValid())) return
                holdBuried()
                if (t % 12 === 0) for (const { spot, size } of buried.values()) burst(dim, up(spot, 0.2), size, [["rastro", 1.4], ["sobe", 1]])
                if (t % 20 === 0) player.onScreenDisplay.setActionBar(msg("§6", text("sand.funeral_ready", Math.ceil((WAVE.buryTicks - t) / 20))))
                yield 1
            }
            if (!state.again) return
            player.playAnimation("animation.jutsu.chao", { blendOutTime: 0.2 })
            sound(dim, "mob.warden.sonic_charge", player.location, 1.5, 0.7)
            for (let t = 0; t < 6; t++) {
                holdBuried()
                yield 1
            }
            // a pancada corre pela areia: do mais perto para o mais longe
            for (const dune of dunes) phase(dune, STRIKE)
            for (const dune of dunes) if (dune.isValid() && Math.random() < 0.6) burst(dim, up(dune.location, 0.3), 1.3, [["torroes", 0.8], ["coroa", 1]])
            const order = [...buried.values()].sort((a, b) => distanceBetween(a.spot, start) - distanceBetween(b.spot, start))
            shakeCamera(player, 1.8, 0.7)
            sound(dim, "mob.warden.dig", player.location, 3, 0.4)
            for (const { target, spot, size, mound } of order) {
                phase(mound, STRIKE)
                burst(dim, up(spot, size * 0.5), size, [["suga_nuvem", 1.6]])
                if (target.isValid()) {
                    hurt(player, target, WAVE.funeral)
                    try { player.runCommand(`execute positioned ${spot.x.toFixed(1)} ${spot.y.toFixed(1)} ${spot.z.toFixed(1)} run camerashake add @a[r=16] 1.4 0.6 positional`) } catch { }
                }
                burst(dim, up(spot, 0.25), size, [["jorro", 3], ["coroa", 1.8], ["onda", 3.4], ["anel", 4], ["fitas", 1.7], ["torroes", 1.8], ["nuvem", 1.8]])
                sound(dim, "random.explode", spot, 2.5, 0.6)
                sound(dim, "mob.irongolem.crack", spot, 2, 0.5)
                sound(dim, "dig.sand", spot, 5, 0.35)
                yield 2
            }
            yield 8
        } finally {
            end(waves, player, state)
            crumble([...sections.filter(({ on }) => on).map(({ sand }) => sand), ...[...buried.values()].map(({ mound }) => mound)], 13)
            mc.system.runTimeout(() => crumble(dunes, 21), 50) // as marcas ficam mais um pouco
        }
    },
})

//-----------------MUGEN SAJIN DAITOPPA: A ONDA QUE REPELE------------------------//
// A areia estoura em volta de quem usa e varre tudo para longe: gente, flechas e jutsus
const BLAST = { damage: 6, radius: 15, knockback: 6, speed: 1.25, charge: 9 }
register({
    item: "areia_rajada",
    settings: { damage: [BLAST, "damage"], radius: [BLAST, "radius", { min: 4, max: 40 }], knockback: [BLAST, "knockback", { max: 30 }], speed: [BLAST, "speed", { min: 0.3, max: 3 }] },
    cost: 70, cooldown: 14, gesture: "repelir_rapido",
    *execute(player) {
        const dim = player.dimension, pushed = new Set()
        for (let t = 0; t < BLAST.charge; t++) {
            gatherSand(dim, player.location, 2.4, t)
            yield 1
        }
        const start = { ...player.location, y: groundAt(dim, player.location, 1, 6) ?? player.location.y }
        shakeCamera(player, 1.6, 0.7)
        yield* sandRing(dim, start, {
            owner: player, radius: BLAST.radius, speed: BLAST.speed,
            onFront(reach) {
                for (const target of targetsIn(player, dim, up(start, 1), reach + 1)) {
                    if (pushed.has(target.id)) continue
                    pushed.add(target.id)
                    const near = 1 - Math.min(1, reach / BLAST.radius), apart = distanceBetween(target.location, start) > 0.1
                    hurt(player, target, BLAST.damage)
                    force(player, target, apart ? flat(start, target.location) : frontOf(player), BLAST.knockback * (0.6 + 0.4 * near), 0.7)
                }
            },
        })
    },
})

//-----------------SABAKU FUYUU: A PLATAFORMA DE VOO------------------------//
const RIDE = { perSecond: 8, speed: 0.85, start: 0.35 }
const SMOOTH = 0.13, RISE = 0.5, SEAT = 0.55, FEET = 0.12 // SEAT: altura do topo da areia no modelo; FEET: onde o jogo põe os pés, medido em jogo
const rides = new Map()
const landing = new Map() // id do jogador -> { player, since }: a queda depois do voo é amortecida pela areia
register({
    item: "areia_voo",
    settings: { chakra_per_second: [RIDE, "perSecond"], max_flight_speed: [RIDE, "speed", { min: 0.1, max: 4 }] },
    cost: 20, cooldown: 4, ownCooldown: true, gesture: "chao",
    takeOver: secondUse(rides),
    prepare: player => mountOf(player) ? fail("riding") : {},
    *execute(player) {
        const state = begin(rides, player), dim = player.dimension, { id } = player, base = { ...player.location }
        const cloud = spawnSand(dim, "nuvem", base, 1, player.getRotation().y)
        let velocity = { x: 0, y: 0.42, z: 0 }, yaw = player.getRotation().y, bend = 0, ramp = 0, offset = FEET - SEAT, out = 0
        landing.delete(id)
        const show = (name, value) => { if (Math.abs(cloud.getProperty(name) - value) > 0.04) cloud.setProperty(name, value) }
        try {
            burst(dim, up(base, 0.15), 1, [["onda", 3], ["coroa", 1.7], ["vortice", 1.7], ["vortice_nuvem", 1.6]])
            sound(dim, "dig.sand", base, 3, 0.5)
            sound(dim, "mob.breeze.shoot", base, 1, 0.6)
            yield 2
            cloud.getComponent("minecraft:rideable")?.addRider(player)
            player.setProperty("fox:em_pe", true)
            player.onScreenDisplay.setActionBar(msg("§6", text("sand.fly"), " §8| §f", text("susanoo.up"), " §8| §f", text("sand.leave")))
            for (let t = 0; !state.again; t++) {
                if (!cloud.isValid()) return
                // agachar desce: o jogo tira do assento, e o voo acaba
                out = mountOf(player) === cloud.id ? 0 : out + 1
                if (out > 6 || inSusanoo(player) || inShukaku(player)) return
                rechargeBlocked.add(id)
                spendMore(player, RIDE.perSecond / 20)
                if (chakraLeft(player) <= 0) {
                    player.onScreenDisplay.setActionBar(msg("§c", text("sand.fell")))
                    return
                }
                const walk = player.inputInfo.getMovementVector(), look = player.getViewDirection(), front = frontOf(player) // x positivo é a esquerda
                const jumps = player.isJumping || player.inputInfo.getButtonState(mc.InputButton.Jump) === mc.ButtonState.Pressed
                ramp = walk.y > 0.3 ? Math.min(1, ramp + 1 / 30) : Math.max(0, ramp - 0.05)
                const quick = (RIDE.start + (RIDE.speed - RIDE.start) * ramp) * walk.y, slide = walk.x * RIDE.speed * 0.6
                const goal = isHeld(player) ? { x: 0, y: 0, z: 0 } : { x: look.x * quick + front.z * slide, y: look.y * quick + (jumps ? RISE : 0), z: look.z * quick - front.x * slide }
                if (t > 8) velocity = addVec(velocity, addVec(goal, velocity, -1), SMOOTH) // antes disso é o impulso da subida
                cloud.clearVelocity()
                cloud.applyImpulse(velocity)
                const missing = ((player.getRotation().y - yaw + 540) % 360 + 360) % 360 - 180
                yaw += missing * 0.3
                cloud.setRotation({ x: 0, y: yaw })
                bend += (Math.max(-1, Math.min(1, -missing / 35 + walk.x * 0.6)) - bend) * 0.2
                const speed = Math.hypot(velocity.x, velocity.z) / Math.max(0.1, RIDE.speed), pos = cloud.location
                show("fox:ritmo", Math.min(1, speed))
                show("fox:curva", Math.max(-1, Math.min(1, bend)))
                show("fox:subida", Math.max(-1, Math.min(1, velocity.y / 0.5)))
                // a areia encosta nos pés dele. Subindo ou descendo as duas posições não são do mesmo instante, então
                // só quase parado dá para medir de novo (um jogador de outro tamanho senta em outra altura)
                if (out === 0 && t > 10 && Math.abs(velocity.y) < 0.04) offset = Math.max(-3, Math.min(4, player.location.y - pos.y - SEAT))
                show("fox:altura", offset)
                // o rastro sai de trás; parada, a areia só escorre
                const tail = addVec(up(pos, 0.1 + offset), { x: -velocity.x, y: 0, z: -velocity.z }, 1.6)
                if (t % 2 === 0) effect(dim, "fox:ar_rastro", tail, 1.1 + speed * 0.7)
                if (t % (speed > 0.4 ? 2 : 6) === 0) effect(dim, "fox:ar_rastro_nuvem", tail, 1 + speed * 0.6)
                if (t % 9 === 0) effect(dim, "fox:ar_cortina", up(pos, -0.1 + offset), 1.6)
                const floor = t % 5 === 0 && groundAt(dim, pos, 0, 4) // rente ao chão, levanta poeira
                if (floor !== false && floor !== undefined) effect(dim, "fox:ar_poeira", { ...pos, y: floor + 0.2 }, 1.2 + speed)
                if (t % 24 === 0) sound(dim, "dig.sand", pos, 0.7, 0.6 + speed * 0.3)
                yield 1
            }
        } finally {
            end(rides, player, state)
            rechargeBlocked.delete(id)
            startUseCooldown(player, "areia_voo", this.cooldown)
            if (cloud.isValid()) {
                const pos = { ...cloud.location }
                if (player.isValid()) try { cloud.getComponent("minecraft:rideable")?.ejectRider(player) } catch { }
                cloud.clearVelocity()
                crumble([cloud], 11)
                burst(dim, pos, 1.6, [["nuvem", 1], ["graos", 1], ["cortina", 1.2]])
                sound(dim, "dig.sand", pos, 2, 0.8)
            }
            if (player.isValid()) {
                player.setProperty("fox:em_pe", false)
                landing.set(id, { player, since: mc.system.currentTick })
            }
        }
    },
})

mc.system.runInterval(() => {
    for (const [id, { player, since }] of landing) {
        const time = mc.system.currentTick - since
        if (!player.isValid() || player.getComponent("minecraft:health").currentValue <= 0 || time > 1200) {
            landing.delete(id)
            continue
        }
        const { y } = player.getVelocity(), near = groundAt(player.dimension, player.location, 0.2, 4 + Math.max(0, -y) * 4) !== undefined
        if (near && y < -0.4) {
            player.addEffect("slow_falling", 15, { showParticles: false })
            effect(player.dimension, "fox:ar_suga_nuvem", player.location, 1.4)
            effect(player.dimension, "fox:ar_sobe", player.location, 1)
        }
        if (time > 5 && (player.isOnGround || player.isInWater)) landing.delete(id)
    }
})
mc.world.afterEvents.playerSpawn.subscribe(({ player }) => { if (player.getProperty("fox:em_pe")) player.setProperty("fox:em_pe", false) })

// Quem saiu do mundo no meio de um jutsu pode deixar areia para trás, salva com o mundo
const ownTypes = ["caixao", "escudo", "onda", "nuvem", "torrao", "monte", "duna", "chaleira", "selo"].map(name => `fox:areia_${name}`)
mc.world.afterEvents.entityLoad.subscribe(({ entity }) => { if (entity.isValid() && ownTypes.includes(entity.typeId)) entity.remove() })
