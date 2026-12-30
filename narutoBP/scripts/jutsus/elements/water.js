import { targetsIn, up, distanceBetween, effect, shove, hurt, slow, normalize, canHurt, aimPoint, projectileJutsu, register, sound, addVec, shakeCamera } from "./base.js"
import { splash } from "./splash.js"
import { fail } from "../../ninja/text.js"

// Teppōdama: três balas de água comprimida, uma atrás da outra.
// O jogo ignora golpes com menos de 10 ticks entre eles, por isso o intervalo de 11.
const BULLETS = { damage: 1.4, count: 3, interval: 11, speed: 1.9, reach: 40 }
register({
    item: "jutsu_teppodama",
    settings: { damage_per_shot: [BULLETS, "damage"], shot_count: [BULLETS, "count", { min: 1, max: 40, integer: true }], range: [BULLETS, "reach", { min: 2, max: 100 }],
        speed: [BULLETS, "speed", { min: 0.1, max: 5 }] },
    cost: 25, cooldown: 4, gesture: "soprar",
    *execute(player) {
        yield 6
        const flying = []
        const last = (BULLETS.count - 1) * BULLETS.interval
        for (let t = 0; t <= last || flying.length; t++) {
            if (t <= last && t % BULLETS.interval === 0) flying.push(bullet(player))
            for (let i = flying.length; i--;) if (flying[i].next().done) flying.splice(i, 1)
            yield 1
        }
    },
})
function bullet(player) {
    const dim = player.dimension
    const pos = addVec(player.getHeadLocation(), player.getViewDirection(), 1)
    const dir = normalize(addVec(aimPoint(player, BULLETS.reach), pos, -1))
    sound(dim, "random.splash", pos, 1.5, 1.6)
    sound(dim, "mob.breeze.shoot", pos, 0.8, 1.5)
    effect(dim, "fox:da_anel", pos, 0.4, dir)
    return projectileJutsu(player, {
        dim, pos, dir, speed: BULLETS.speed, reach: BULLETS.reach, radius: 1.2,
        onFly(p) {
            effect(dim, "fox:ag_luz", p, 0.6)
            effect(dim, "fox:ag_bala", p, 0.6)
            effect(dim, "fox:da_gotas", p, 0.5)
            effect(dim, "fox:da_espuma", addVec(p, dir, -0.8), 0.55)
        },
        onHit(p, target) {
            splash(dim, p, 0.9)
            if (!target) return
            hurt(player, target, BULLETS.damage)
            shove(target, dir, 0.8, 0.25)
            try { target.extinguishFire() } catch { }
        },
    })
}

// Suirō: prende o alvo em uma esfera de água. Quebra se você se afastar demais.
const PRISON = { damage: 1.1, reach: 16, ticks: 90, maxDistanceAway: 20, immune: ["fox:shukaku", "fox:kurama", "minecraft:ender_dragon", "minecraft:wither", "minecraft:warden"] }
register({
    item: "jutsu_suiro",
    settings: { damage_every_0_9_seconds: [PRISON, "damage"], duration_seconds: [PRISON, "ticks", { min: 0.5, max: 60, x: 20 }], range: [PRISON, "reach", { min: 2, max: 50 }] },
    cost: 50, cooldown: 15, gesture: "estender",
    prepare(player) {
        const aim = aimPoint(player, PRISON.reach)
        const target = targetsIn(player, player.dimension, aim, 2.5).sort((a, b) => distanceBetween(a.location, aim) - distanceBetween(b.location, aim))[0]
        if (!target) return fail("aim_target", PRISON.reach)
        return PRISON.immune.includes(target.typeId) ? fail("too_strong") : target
    },
    *execute(player, target) {
        yield 6
        if (!target.isValid()) return
        const dim = target.dimension, caught = up(target.location, 0.4)
        sound(dim, "random.splash", caught, 2, 0.6)
        sound(dim, "mob.elderguardian.curse", caught, 0.5, 1.6)
        splash(dim, target.location, 0.9)
        for (let t = 0; t < PRISON.ticks; t++) {
            if (!canHurt(target, player) || target.dimension.id !== dim.id || player.dimension.id !== dim.id) break
            if (distanceBetween(player.location, caught) > PRISON.maxDistanceAway) break
            target.teleport(caught, { keepVelocity: false })
            const center = up(caught, 0.9)
            if (t % 4 === 0) effect(dim, "fox:ag_esfera", center, 1.7)
            if (t % 5 === 0) effect(dim, "fox:da_bolhas", caught, 0.35)
            if (t % 3 === 0) effect(dim, "fox:da_gotas", up(caught, -0.4), 0.35)
            if (t % 12 === 0) effect(dim, "fox:da_poca", up(caught, -0.3), 0.9)
            if (t % 10 === 0) slow(target, 15, 6)
            if (t % 15 === 0) sound(dim, "random.swim", center, 1.5, 0.7)
            if (t % 18 === 9) hurt(player, target, PRISON.damage)
            yield 1
        }
        effect(dim, "fox:da_espuma", up(caught, 1), 1.6)
        splash(dim, caught, 1.3)
    },
})

// Suijinheki: cortina de água em volta do jogador. Afasta inimigos e engole projéteis.
const CURTAIN = { damage: 0.4, radius: 3.2, ticks: 100, columns: 10 }
register({
    item: "jutsu_suijinheki",
    settings: { damage_per_hit: [CURTAIN, "damage"], radius: [CURTAIN, "radius", { min: 1, max: 15 }], duration_seconds: [CURTAIN, "ticks", { min: 0.5, max: 60, x: 20 }] },
    cost: 40, cooldown: 15, gesture: "chao",
    *execute(player) {
        yield 6
        splash(player.dimension, player.location, 1.6)
        shakeCamera(player, 0.3, 0.4)
        for (let t = 0; t < CURTAIN.ticks; t++) {
            const dim = player.dimension, center = player.location
            // meia volta de colunas por tick: a cortina parece girar
            for (let i = t % 2; i < CURTAIN.columns; i += 2) {
                const a = i / CURTAIN.columns * Math.PI * 2 + t * 0.06
                const column = { x: center.x + Math.cos(a) * CURTAIN.radius, y: center.y, z: center.z + Math.sin(a) * CURTAIN.radius }
                effect(dim, "fox:ag_cortina", column, 1.15)
                if ((i + t) % 5 === 0) effect(dim, "fox:da_espuma", up(column, 0.2), 0.8) // onde a água bate no chão
                if ((i + t) % 7 === 0) effect(dim, "fox:da_gotas", up(column, 2.8), 0.4)
            }
            if (t % 15 === 0) {
                effect(dim, "fox:da_poca", up(center, 0.1), 2.2)
                sound(dim, "random.swim", center, 1.5, 0.6)
            }
            if (t % 20 === 0) player.addEffect("resistance", 30, { amplifier: 1, showParticles: false })
            for (const near of dim.getEntities({ location: up(center, 1), maxDistance: CURTAIN.radius + 1 })) {
                if (!near.isValid() || near.id === player.id) continue
                if (near.hasComponent("minecraft:projectile")) {
                    // só o que vem na direção do jogador; os jutsus dele saem livremente
                    const velocity = near.getVelocity(), toward = addVec(center, near.location, -1)
                    if (velocity.x * toward.x + velocity.z * toward.z <= 0) continue
                    effect(dim, "fox:da_coroa", near.location, 0.4)
                    effect(dim, "fox:da_espuma", near.location, 0.7)
                    sound(dim, "random.splash", near.location, 1, 1.5)
                    // tridente é item de alguém: só para no ar e cai
                    if (near.typeId === "minecraft:thrown_trident") near.clearVelocity()
                    else near.remove()
                } else if (t % 10 === 0 && canHurt(near, player)) {
                    hurt(player, near, CURTAIN.damage)
                    shove(near, normalize({ ...addVec(near.location, center, -1), y: 0 }), 1.6, 0.3)
                }
            }
            yield 1
        }
    },
})
