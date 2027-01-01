import { targetsIn, groundAt, up, distanceBetween, effect, shove, hurt, frontOf, normalize, canHurt, aimPoint, projectileJutsu, ignite, register, sound, addVec, shakeCamera } from "./base.js"
import { tryDodge } from "../../ninja/dodge.js"
import { asReturned, fanOnPath, turnBack } from "../../ninja/gunbai.js"

const mouthOf = player => addVec(player.getHeadLocation(), player.getViewDirection(), 1.2)

// Bola de fogo: corpo alaranjado, miolo claro e a luz em volta
function fireball(dim, pos, scaleSize) {
    effect(dim, "fox:ka_corpo", pos, scaleSize)
    effect(dim, "fox:ka_bola", pos, scaleSize)
    effect(dim, "fox:ka_luz", pos, scaleSize)
}

// Junta fogo na boca antes de soltar
function* inhale(player, ticks) {
    sound(player.dimension, "fire.ignite", player.location, 1.5, 0.7)
    for (let t = 0; t < ticks; t += 2) {
        const mouth = mouthOf(player)
        effect(player.dimension, "fox:ka_sugar", mouth, 1)
        fireball(player.dimension, mouth, 0.12 + t / 30)
        yield 2
    }
}

function blast(dim, pos, scaleSize) {
    effect(dim, "fox:ka_clarao", pos, scaleSize * 2)
    effect(dim, "fox:ka_estouro_corpo", pos, scaleSize)
    effect(dim, "fox:ka_estouro", pos, scaleSize)
    effect(dim, "fox:ka_fagulha", pos, scaleSize)
    effect(dim, "fox:ka_anel", pos, scaleSize * 1.6)
    effect(dim, "fox:ka_brasa", pos, scaleSize * 2)
    effect(dim, "fox:ka_fumaca", pos, scaleSize * 1.6)
}

// Goukakyuu: bola de fogo que cresce no caminho e explode no impacto.
const FIREBALL = { damage: 6, splashDamage: 4, radius: 5, speed: 1.3, reach: 45, burnSeconds: 3 }
register({
    item: "fireball_item",
    settings: { damage: [FIREBALL, "damage"], splash_damage: [FIREBALL, "splashDamage"], explosion_radius: [FIREBALL, "radius", { min: 1, max: 40 }],
        range: [FIREBALL, "reach", { min: 2, max: 100 }], speed: [FIREBALL, "speed", { min: 0.1, max: 5 }], burning_seconds: [FIREBALL, "burnSeconds", { max: 60 }] },
    cost: 20, cooldown: 5, breath: 18,
    *execute(player) {
        const dim = player.dimension
        yield* inhale(player, 12)
        const pos = mouthOf(player)
        const dir = normalize(addVec(aimPoint(player, FIREBALL.reach), pos, -1))
        sound(dim, "mob.ghast.fireball", pos, 2, 0.7)
        shakeCamera(player, 0.4, 0.3)
        yield* projectileJutsu(player, {
            dim, pos, dir, speed: FIREBALL.speed, reach: FIREBALL.reach, radius: 1.7,
            onFly(p, t) {
                const scaleSize = Math.min(1.7, 0.7 + t * 0.12)
                fireball(dim, p, scaleSize)
                effect(dim, "fox:ka_chama", addVec(p, dir, -scaleSize * 0.7), scaleSize)
                if (t % 2 === 0) effect(dim, "fox:ka_brasa", p, scaleSize * 0.6)
                if (t % 3 === 0) effect(dim, "fox:ka_fumaca", addVec(p, dir, -scaleSize * 1.5), scaleSize)
                if (t % 8 === 0) sound(dim, "mob.blaze.shoot", p, 1, 0.6)
            },
            onHit(p, target) {
                blast(dim, p, 1.6)
                sound(dim, "random.explode", p, 2, 0.8)
                shakeCamera(player, 0.8, 0.4)
                const around = targetsIn(player, dim, p, FIREBALL.radius)
                if (target && !around.some(e => e.id === target.id)) around.push(target) // chefe largo, com o centro longe
                for (const near of around) {
                    hurt(player, near, near.id === target?.id ? FIREBALL.damage : FIREBALL.splashDamage)
                    ignite(near, FIREBALL.burnSeconds)
                    shove(near, normalize({ ...addVec(near.location, p, -1), y: 0 }), 1.5, 0.45)
                }
            },
        })
    },
})

// Housenka: sete chamas que fazem curva atrás dos inimigos perto da mira.
const PHOENIX = { fireballs: 7, damage: 1, radius: 1.3, speed: 0.95, reach: 28, ticks: 50, burnSeconds: 2 }

function phoenixTargets(player) {
    const dim = player.dimension, eyes = player.getHeadLocation(), aim = player.getViewDirection()
    return targetsIn(player, dim, eyes, PHOENIX.reach)
        .map(target => {
            const center = up(target.location, 0.9), toward = normalize(addVec(center, eyes, -1))
            return { target, center, toward, aligned: toward.x * aim.x + toward.y * aim.y + toward.z * aim.z }
        })
        .filter(({ center, toward, aligned }) => aligned > 0.75
            && !dim.getBlockFromRay(eyes, toward, { maxDistance: Math.max(0.1, distanceBetween(eyes, center) - 1), includePassableBlocks: false }))
        .sort((a, b) => b.aligned - a.aligned)
        .map(({ target }) => target)
}

register({
    item: "hosenka_item",
    settings: { damage_per_fireball: [PHOENIX, "damage"], fireball_count: [PHOENIX, "fireballs", { min: 1, max: 40, integer: true }], range: [PHOENIX, "reach", { min: 2, max: 100 }],
        speed: [PHOENIX, "speed", { min: 0.1, max: 5 }], burning_seconds: [PHOENIX, "burnSeconds", { max: 60 }] },
    cost: 30, cooldown: 6, breath: () => 12 + PHOENIX.fireballs * 2,
    *execute(player) {
        const dim = player.dimension
        yield* inhale(player, 8)
        const targets = phoenixTargets(player)
        const flames = []
        // O jogo ignora golpes muito seguidos no mesmo alvo; aqui eles somam e saem a cada 10 ticks
        const hits = new Map()
        for (let t = 0; t < PHOENIX.ticks + PHOENIX.fireballs * 2 + 12; t++) {
            if (t % 2 === 0 && t / 2 < PHOENIX.fireballs) {
                const i = t / 2, aim = player.getViewDirection(), side = normalize({ x: -aim.z, y: 0, z: aim.x || 0.001 })
                const fan = (i - (PHOENIX.fireballs - 1) / 2) * 0.22
                const pos = mouthOf(player)
                flames.push({ pos, t: 0, dodged: new Set(), target: targets[i % (targets.length || 1)], dir: normalize(addVec(up(aim, 0.12 + (i % 2) * 0.16), side, fan)) })
                sound(dim, "mob.blaze.shoot", pos, 1, 1.1 + i * 0.06)
            }
            for (let i = flames.length - 1; i >= 0; i--) if (meetFan(flames[i]), asReturned(flames[i].back, () => fly(flames[i]))) flames.splice(i, 1)
            for (const [id, strike] of hits) {
                if (!strike.damage || t < strike.free) continue
                if (asReturned(strike.back, () => canHurt(strike.target, player))) {
                    asReturned(strike.back, () => {
                        hurt(player, strike.target, strike.damage)
                        ignite(strike.target, PHOENIX.burnSeconds)
                    })
                    strike.damage = 0
                    strike.free = t + 10
                } else hits.delete(id)
            }
            if (t / 2 >= PHOENIX.fireballs && !flames.length && ![...hits.values()].some(strike => strike.damage)) return
            yield 1
        }

        // A Gunbai devolve a chama, que passa a perseguir quem a lançou
        function meetFan(flame) {
            const shooter = flame.back?.by ?? player, guard = fanOnPath(dim, flame.pos, flame.dir, PHOENIX.speed, shooter, PHOENIX.radius, "hosenka_item")
            if (guard) Object.assign(flame, { back: turnBack(guard, player, shooter, flame.pos, flame.dir), target: shooter, t: 0, dodged: new Set() })
        }

        // Devolve true quando a chama acaba
        function fly(flame) {
            if (flame.target && canHurt(flame.target, player)) {
                const toward = normalize(addVec(up(flame.target.location, 0.9), flame.pos, -1))
                flame.dir = normalize(addVec(flame.dir, toward, Math.min(1.2, 0.05 + flame.t * 0.05)))
            }
            const wall = dim.getBlockFromRay(flame.pos, flame.dir, { maxDistance: PHOENIX.speed, includePassableBlocks: false })
            const onPath = wall ? [] : dim.getEntitiesFromRay(flame.pos, flame.dir, { maxDistance: PHOENIX.speed }).map(r => r.entity).filter(e => canHurt(e, player))
            const struck = [...onPath, ...targetsIn(player, dim, flame.pos, PHOENIX.radius)].find(e => !flame.dodged.has(e.id) && (!tryDodge(e, flame.dir) || !flame.dodged.add(e.id)))
            if (flame.dodged.has(flame.target?.id)) flame.target = undefined // passou direto por quem desviou
            if (struck || wall || ++flame.t > PHOENIX.ticks) {
                blast(dim, flame.pos, 0.55)
                sound(dim, "random.explode", flame.pos, 0.6, 1.7)
                if (struck) {
                    const strike = hits.get(struck.id) ?? { target: struck, damage: 0, free: 0, back: flame.back }
                    strike.damage += PHOENIX.damage
                    hits.set(struck.id, strike)
                }
                return true
            }
            flame.pos = addVec(flame.pos, flame.dir, PHOENIX.speed)
            fireball(dim, flame.pos, 0.42)
            effect(dim, "fox:ka_chama", flame.pos, 0.4)
            if (flame.t % 3 === 0) effect(dim, "fox:ka_brasa", flame.pos, 0.3)
        }
    },
})

// Gouka Mekkyaku: uma muralha de fogo mais alta que uma casa, que avança em leque, continua queimando e deixa brasas.
// O fogo é só efeito e dano: não queima blocos.
const FIRE_SEA = { damage: 7, groundFire: 0.6, reach: 27, rays: 9, spread: 100, height: 9, rockWall: 50, ground: 60, breath: 30, burnSeconds: 4 }
register({
    item: "goukamekkyaku_item",
    settings: { damage: [FIRE_SEA, "damage"], ground_fire_damage: [FIRE_SEA, "groundFire"], range: [FIRE_SEA, "reach", { min: 3, max: 50 }],
        burning_seconds: [FIRE_SEA, "burnSeconds", { max: 60 }] },
    cost: 60, cooldown: 18, breath: 16 + FIRE_SEA.breath,
    *execute(player) {
        const dim = player.dimension
        yield* inhale(player, 16)
        const front = frontOf(player), mouth = mouthOf(player)
        sound(dim, "mob.enderdragon.growl", mouth, 1.5, 1.4)
        sound(dim, "mob.ghast.fireball", mouth, 3, 0.5)
        effect(dim, "fox:ka_clarao", mouth, 2.5)
        shakeCamera(player, 1.2, 1.6)
        const rays = Array.from({ length: FIRE_SEA.rays }, (_, i) => {
            const a = (i / (FIRE_SEA.rays - 1) - 0.5) * FIRE_SEA.spread * Math.PI / 180
            return { stopped: false, pos: { ...player.location }, dir: { x: front.x * Math.cos(a) - front.z * Math.sin(a), y: 0, z: front.x * Math.sin(a) + front.z * Math.cos(a) } }
        })
        const hitTargets = new Set(), flames = [] // flames: onde o fogo passou, { p, altura }

        // O sopro sai da boca e alimenta a muralha
        const blowBreath = t => {
            if (t >= FIRE_SEA.breath) return
            effect(dim, "fox:ka_jato", mouth, 1, rays[(t * 4) % FIRE_SEA.rays].dir)
            effect(dim, "fox:ka_jato", mouth, 1.1, front)
            if (t % 3 === 0) effect(dim, "fox:ka_luz", addVec(mouth, front, 1.5), 1.6)
        }
        const blaze = ({ p, height }, strength) => {
            const center = up(p, height * strength * 0.32)
            effect(dim, "fox:ka_muro", center, height * strength)
            effect(dim, "fox:ka_muro_luz", center, height * strength)
        }

        let t = 0
        for (let d = 1.5; d <= FIRE_SEA.reach; d += 1.5, t++) {
            const height = Math.min(FIRE_SEA.height, 1.5 + d * 0.45) // cresce enquanto avança
            for (const [i, radius] of rays.entries()) {
                if (radius.stopped) continue
                const nextOne = addVec(radius.pos, radius.dir, 1.5)
                const y = groundAt(dim, nextOne, 1.6, 4)
                // paredes e abismos seguram o fogo
                if (y === undefined || dim.getBlockFromRay(up(radius.pos, 1.6), radius.dir, { maxDistance: 1.5, includePassableBlocks: false })) {
                    radius.stopped = true
                    continue
                }
                radius.pos = { ...nextOne, y }
                const flame = { p: radius.pos, height }
                flames.push(flame)
                blaze(flame, 1)
                if ((i + t) % 2 === 0) effect(dim, "fox:ka_brasa", up(radius.pos, height * 0.5), 1.4)
                if ((i + t) % 3 === 0) effect(dim, "fox:ka_luz", up(radius.pos, height * 0.35), height * 0.45)
                if ((i + t) % 4 === 0) effect(dim, "fox:ka_fumaca", up(radius.pos, height * 0.9), height * 0.3)
                for (const target of targetsIn(player, dim, up(radius.pos, 1.5), 3.2)) {
                    if (hitTargets.has(target.id)) continue
                    hitTargets.add(target.id)
                    hurt(player, target, FIRE_SEA.damage)
                    ignite(target, FIRE_SEA.burnSeconds)
                    shove(target, radius.dir, 1.6, 0.4)
                }
            }
            blowBreath(t)
            if (t % 4 === 0) sound(dim, "mob.blaze.shoot", addVec(mouth, front, d), 2, 0.5)
            yield 1
        }

        // A muralha segue de pé, principalmente na frente, e depois baixa até virar brasa
        const farAway = flames.slice(-Math.min(flames.length, FIRE_SEA.rays * 7))
        const pickRandom = list => list[Math.floor(Math.random() * list.length)]
        for (let left = FIRE_SEA.rockWall + FIRE_SEA.ground; left > 0 && flames.length; left--, t++) {
            blowBreath(t)
            const strength = Math.min(1, (left - FIRE_SEA.ground) / FIRE_SEA.rockWall + 0.45)
            if (left > FIRE_SEA.ground) for (let i = 0; i < 5; i++) blaze(pickRandom(i < 3 ? farAway : flames), strength * (0.8 + Math.random() * 0.4))
            else for (let i = 0; i < 5; i++) effect(dim, "fox:ka_chao", up(pickRandom(flames).p, 0.4), 1.6)
            if (left % 4 === 0) effect(dim, "fox:ka_brasa", up(pickRandom(farAway).p, 2), 1.5)
            if (left % 6 === 0) effect(dim, "fox:ka_fumaca", up(pickRandom(farAway).p, 5), 2.6)
            if (left % 20 === 0) sound(dim, "fire.fire", addVec(player.location, front, 10), 3, 0.7)
            if (left % 20 === 10) {
                const inside = new Map(flames.filter((_, i) => i % 2 === 0).flatMap(({ p }) => targetsIn(player, dim, up(p, 0.8), 2.2)).map(target => [target.id, target]))
                for (const target of inside.values()) {
                    hurt(player, target, FIRE_SEA.groundFire)
                    ignite(target, 3)
                }
            }
            yield 1
        }
    },
})
