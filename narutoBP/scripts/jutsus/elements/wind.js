import { targetsIn, groundAt, up, distanceBetween, effect, force, shove, hurt, frontOf, slow, normalize, aimPoint, projectileJutsu, register, sound, addVec, shakeCamera } from "./base.js"

// Daitoppa: um sopro que varre tudo na frente. Pouco dano, muito empurrão.
const GUST = { damage: 2, reach: 14, knockback: 5, spread: 0.6 } // spread: 1 = só em linha reta, 0 = meia volta
register({
    item: "jutsu_daitoppa",
    settings: { damage: [GUST, "damage"], range: [GUST, "reach", { min: 2, max: 50 }], knockback: [GUST, "knockback", { max: 30 }] },
    cost: 25, cooldown: 4, gesture: "soprar",
    *execute(player) {
        yield 7
        const dim = player.dimension, mouth = player.getHeadLocation(), dir = player.getViewDirection()
        sound(dim, "mob.enderdragon.flap", mouth, 2, 0.7)
        sound(dim, "item.trident.riptide_2", mouth, 1, 0.8)
        shakeCamera(player, 0.5, 0.4)
        const hitTargets = new Set()
        // a frente do vento avança; quem está mais longe é atingido depois
        for (let front = 2; front <= GUST.reach; front += 2) {
            const center = addVec(mouth, dir, front)
            effect(dim, "fox:ve_lufada", addVec(mouth, dir, front - 1), 0.5 + front / 7, dir)
            effect(dim, "fox:ve_anel", center, 0.4 + front / 9, dir)
            const y = groundAt(dim, center, 1, 4)
            if (y !== undefined) effect(dim, "fox:te_poeira", { ...center, y: y + 0.2 }, 0.8)
            for (const target of targetsIn(player, dim, mouth, front + 1)) {
                const toward = normalize(addVec(up(target.location, 0.8), mouth, -1))
                const aligned = toward.x * dir.x + toward.y * dir.y + toward.z * dir.z
                if (hitTargets.has(target.id) || (aligned < GUST.spread && distanceBetween(target.location, mouth) > 2.5)) continue
                hitTargets.add(target.id)
                hurt(player, target, GUST.damage)
                force(player, target, normalize({ x: dir.x, y: 0, z: dir.z }), GUST.knockback, 0.6)
            }
            yield 1
        }
    },
})

// Daikamaitachi: ciclone que avança pelo chão, prende e corta quem estiver dentro.
const WEASEL = { damage: 0.8, radius: 3.2, speed: 0.35, ticks: 80 }
register({
    item: "jutsu_kamaitachi",
    settings: { damage_per_slash: [WEASEL, "damage"], radius: [WEASEL, "radius", { min: 1, max: 20 }], duration_seconds: [WEASEL, "ticks", { min: 0.5, max: 60, x: 20 }] },
    cost: 45, cooldown: 10, gesture: "estender",
    *execute(player) {
        yield 8
        const dim = player.dimension, dir = frontOf(player)
        let pos = addVec(player.location, dir, 2)
        sound(dim, "item.trident.riptide_3", pos, 2, 0.6)
        for (let t = 0; t < WEASEL.ticks; t++) {
            const trapped = targetsIn(player, dim, up(pos, 1), WEASEL.radius)
            // com alguém dentro, quase para: é o que mantém o alvo preso
            const near = trapped.some(target => Math.hypot(target.location.x - pos.x, target.location.z - pos.z) < 2)
            const nextOne = addVec(pos, dir, near ? 0.04 : WEASEL.speed)
            const y = groundAt(dim, nextOne, 1.5, 4)
            // para de avançar em paredes e abismos, mas continua girando no lugar
            if (y !== undefined && Math.abs(y - pos.y) <= 1.6 && !dim.getBlockFromRay(up(pos, 1.6), dir, { maxDistance: 1, includePassableBlocks: false })) pos = { ...nextOne, y }

            if (t % 2 === 0) effect(dim, "fox:ve_ciclone", pos, 1)
            if (t % 3 === 0) {
                const a = Math.random() * Math.PI * 2, r = Math.random() * 1.8
                effect(dim, "fox:ve_corte", { x: pos.x + Math.cos(a) * r, y: pos.y + 0.5 + Math.random() * 3, z: pos.z + Math.sin(a) * r }, 1)
            }
            if (t % 8 === 0) {
                effect(dim, "fox:te_poeira", up(pos, 0.2), 1)
                sound(dim, "mob.enderdragon.flap", pos, 1, 1.5)
            }
            for (const target of trapped) {
                if (!target.isValid()) continue
                if (t % 5 === 0) force(player, target, normalize({ ...addVec(pos, target.location, -1), y: 0 }), 0.5, 0.22)
                if (t % 10 !== 0) continue
                hurt(player, target, WEASEL.damage)
                effect(dim, "fox:ve_corte", up(target.location, 1), 1.3)
                sound(dim, "item.trident.throw", target.location, 1.2, 1.3)
            }
            yield 1
        }
        for (const target of targetsIn(player, dim, up(pos, 1), WEASEL.radius + 0.5)) shove(target, dir, 1, 0.9)
        effect(dim, "fox:ve_anel", up(pos, 0.3), 1.6, { x: 0, y: 1, z: 0 })
    },
})

// Shinkū Taigyoku: ar comprimido em uma esfera pesada, que estoura no impacto.
const VACUUM = { damage: 5, splashDamage: 3, radius: 3.5, speed: 1.5, reach: 45 }
register({
    item: "jutsu_shinku",
    settings: { damage: [VACUUM, "damage"], splash_damage: [VACUUM, "splashDamage"], explosion_radius: [VACUUM, "radius", { min: 1, max: 40 }],
        range: [VACUUM, "reach", { min: 2, max: 100 }], speed: [VACUUM, "speed", { min: 0.1, max: 5 }] },
    cost: 40, cooldown: 7, gesture: "soprar",
    *execute(player) {
        const dim = player.dimension
        for (let t = 0; t < 12; t += 2) { // puxa o ar antes de soltar
            const mouth = addVec(player.getHeadLocation(), player.getViewDirection(), 1.2)
            effect(dim, "fox:ve_sugar", mouth, 1)
            effect(dim, "fox:ve_esfera", mouth, 0.15 + t / 22)
            yield 2
        }
        const pos = addVec(player.getHeadLocation(), player.getViewDirection(), 1.2)
        const dir = normalize(addVec(aimPoint(player, VACUUM.reach), pos, -1))
        sound(dim, "mob.breeze.shoot", pos, 2, 0.7)
        sound(dim, "random.explode", pos, 0.6, 1.8)
        effect(dim, "fox:ve_anel", pos, 1, dir)
        shakeCamera(player, 0.4, 0.3)
        yield* projectileJutsu(player, {
            dim, pos, dir, speed: VACUUM.speed, reach: VACUUM.reach, radius: 1.6,
            onFly(p, t) {
                effect(dim, "fox:ve_esfera", p, 0.85)
                if (t % 3 === 0) effect(dim, "fox:ve_anel", p, 0.45, dir)
            },
            onHit(p, target) {
                effect(dim, "fox:ve_esfera", p, 2)
                effect(dim, "fox:ve_anel", p, 1.8, dir)
                effect(dim, "fox:te_poeira", p, 1.6)
                for (let i = 0; i < 4; i++) effect(dim, "fox:ve_corte", p, 1.8)
                sound(dim, "random.explode", p, 1.5, 1.4)
                sound(dim, "mob.breeze.death", p, 1.5, 0.8)
                const around = targetsIn(player, dim, p, VACUUM.radius)
                if (target && !around.some(e => e.id === target.id)) around.push(target) // chefe largo, com o centro longe
                for (const near of around) {
                    hurt(player, near, near.id === target?.id ? VACUUM.damage : VACUUM.splashDamage)
                    shove(near, dir, 3, 0.5)
                    slow(near, 20, 1)
                }
            },
        })
    },
})
