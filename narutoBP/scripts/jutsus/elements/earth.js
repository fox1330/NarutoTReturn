import * as mc from "@minecraft/server"
import { targetsIn, groundAt, up, effect, force, shove, hurt, frontOf, yawOf, paralyze, normalize, aimPoint, register, sound, addVec, shakeCamera, endedAbsorbed } from "./base.js"
import { fail } from "../../ninja/text.js"

// Doryūheki: muralha que sobe na frente do jogador e desmancha sozinha.
const WALL = { width: 7, height: 4, distanceBetween: 3, seconds: 12, blockEntity: "minecraft:packed_mud" }
const PLANTS = ["minecraft:short_grass", "minecraft:fern", "minecraft:deadbush", "minecraft:snow_layer"]
const KEY = "fox:muralha_"

// A lista de blocos fica salva no mundo: se ele fechar com a muralha de pé, ela some na volta
function dismantle(key) {
    const { d, b } = JSON.parse(String(mc.world.getDynamicProperty(key)))
    const dim = mc.world.getDimension(d)
    const remaining = b.filter(([x, y, z, before]) => {
        try {
            const blockEntity = dim.getBlock({ x, y, z })
            if (!blockEntity) return true
            if (blockEntity.typeId !== WALL.blockEntity) return false // alguém quebrou ou trocou
            blockEntity.setType(before || "minecraft:air")
            if (y % 2 === 0) effect(dim, "fox:te_pedras", { x: x + 0.5, y: y + 0.5, z: z + 0.5 }, 0.6)
            return false
        } catch { return true } // chunk descarregado
    })
    mc.world.setDynamicProperty(key, remaining.length ? JSON.stringify({ d, b: remaining }) : undefined)
    if (remaining.length) mc.system.runTimeout(() => dismantle(key), 100)
}
mc.system.run(() => {
    for (const key of mc.world.getDynamicPropertyIds()) if (key.startsWith(KEY)) dismantle(key)
})

register({
    item: "jutsu_doryuheki",
    settings: { width: [WALL, "width", { min: 1, max: 31, integer: true }], height: [WALL, "height", { min: 1, max: 20, integer: true }],
        duration_seconds: [WALL, "seconds", { min: 1, max: 300, integer: true }] },
    cost: 30, cooldown: 14, gesture: "chao",
    *execute(player) {
        yield 8
        const dim = player.dimension, front = frontOf(player), side = { x: -front.z, y: 0, z: front.x }
        const middle = addVec(player.location, front, WALL.distanceBetween)
        const columns = new Map()
        for (let i = -WALL.width / 2 + 0.25; i < WALL.width / 2; i += 0.5) {
            const p = addVec(middle, side, i), x = Math.floor(p.x), z = Math.floor(p.z)
            const y = columns.has(`${x},${z}`) ? undefined : groundAt(dim, { x: x + 0.5, y: middle.y, z: z + 0.5 }, 2.5, 5)
            if (y !== undefined) columns.set(`${x},${z}`, { x, y, z, high: Math.abs(i) > WALL.width / 2 - 1 ? WALL.height - 1 : WALL.height })
        }
        // tira todo mundo do caminho, para ninguém ficar preso dentro da parede
        for (const target of targetsIn(player, dim, middle, WALL.width / 2 + 1)) {
            const outward = addVec(target.location, middle, -1), inFront = outward.x * front.x + outward.z * front.z
            if (Math.abs(inFront) < 1.5) shove(target, front, 1.5, 0.35)
        }
        sound(dim, "mob.irongolem.crack", middle, 2, 0.6)
        shakeCamera(player, 0.6, 0.6)

        const key = KEY + Date.now() + player.id
        const placed = []
        try {
            for (let level = 0; level < WALL.height; level++) {
                for (const { x, y, z, high } of columns.values()) {
                    const center = { x: x + 0.5, y: y + level, z: z + 0.5 }
                    if (level === 0) effect(dim, "fox:te_poeira", center, 0.8)
                    const blockEntity = level < high && dim.getBlock({ x, y: y + level, z })
                    if (!blockEntity || !(blockEntity.isAir || PLANTS.includes(blockEntity.typeId))) continue
                    placed.push(blockEntity.isAir ? [x, y + level, z] : [x, y + level, z, blockEntity.typeId])
                    mc.world.setDynamicProperty(key, JSON.stringify({ d: dim.id, b: placed }))
                    blockEntity.setType(WALL.blockEntity)
                    effect(dim, "fox:te_pedras", center, 0.5)
                }
                sound(dim, "dig.stone", middle, 2, 0.6 + level * 0.1)
                yield 2
            }
        } finally {
            // vale mesmo se o jogador morrer ou sair com a muralha subindo
            if (placed.length) mc.system.runTimeout(() => {
                sound(dim, "mob.irongolem.crack", middle, 1.5, 0.8)
                dismantle(key)
            }, endedAbsorbed() ? 1 : WALL.seconds * 20)
        }
    },
})

// Doryūsō: fileira de lanças de rocha que brota do chão até onde você aponta.
const SPIKES = { damage: 6, count: 9, spacing: 1.5, radius: 1.6 }
register({
    item: "jutsu_doryuso",
    settings: { damage: [SPIKES, "damage"], spike_count: [SPIKES, "count", { min: 1, max: 40, integer: true }], radius: [SPIKES, "radius", { min: 0.5, max: 10 }] },
    cost: 35, cooldown: 6, gesture: "chao",
    *execute(player) {
        yield 8
        const dim = player.dimension, dir = frontOf(player), hitTargets = new Set()
        let pos = addVec(player.location, dir, 0.8)
        for (let i = 0; i < SPIKES.count; i++) {
            pos = addVec(pos, dir, SPIKES.spacing)
            const y = groundAt(dim, pos, 2.5, 4)
            if (y === undefined) return // abismo ou parede alta: a fileira acaba ali
            pos = { ...pos, y }
            const yaw = yawOf(dir) + (i % 2 ? 25 : -25)
            const spike = dim.spawnEntity("fox:lanca_terra", pos) // some sozinha (timer da entidade)
            spike.teleport(pos, { rotation: { x: 0, y: yaw } })
            effect(dim, "fox:te_pedras", pos, 1)
            effect(dim, "fox:te_poeira", up(pos, 0.2), 0.8)
            sound(dim, "mob.irongolem.crack", pos, 1.2, 0.8 + i * 0.05)
            if (i % 3 === 0) shakeCamera(player, 0.35, 0.3)
            for (const target of targetsIn(player, dim, up(pos, 0.8), SPIKES.radius)) {
                if (hitTargets.has(target.id)) continue
                hitTargets.add(target.id)
                hurt(player, target, SPIKES.damage)
                shove(target, dir, 0.4, 0.8)
            }
            yield 2
        }
    },
})

// Yomi Numa: pântano onde a mira aponta. Prende e puxa para baixo quem está nele.
const SWAMP = { damage: 0.9, radius: 5, ticks: 140, reach: 24 }
register({
    item: "jutsu_yominuma",
    settings: { damage_per_second: [SWAMP, "damage"], radius: [SWAMP, "radius", { min: 1, max: 20 }], duration_seconds: [SWAMP, "ticks", { min: 0.5, max: 60, x: 20 }],
        range: [SWAMP, "reach", { min: 2, max: 100 }] },
    cost: 45, cooldown: 14, gesture: "chao",
    prepare(player) {
        const aim = aimPoint(player, SWAMP.reach)
        const y = groundAt(player.dimension, aim, 1.5, 12)
        return y === undefined ? fail("aim_ground") : { ...aim, y }
    },
    *execute(player, center) {
        yield 8
        const dim = player.dimension
        sound(dim, "mob.warden.dig", center, 1.5, 1.2)
        shakeCamera(player, 0.3, 0.8)
        for (let t = 0; t < SWAMP.ticks; t++) {
            if (t % 20 === 0) effect(dim, "fox:te_lama", up(center, 0.06 + (t / 20 % 2) * 0.01), SWAMP.radius)
            if (t % 4 === 0) effect(dim, "fox:te_bolha", up(center, 0.1), SWAMP.radius)
            if (t % 25 === 0) sound(dim, "bubble.pop", center, 2, 0.5)
            if (t % 5 === 0) for (const target of targetsIn(player, dim, center, SWAMP.radius)) {
                if (target.location.y > center.y + 1.5) continue // voando ou pulando por cima
                paralyze(target, 10)
                const inward = normalize({ ...addVec(center, target.location, -1), y: 0 })
                force(player, target, inward, 0.25, -0.2)
                if (t % 20 === 0) {
                    hurt(player, target, SWAMP.damage)
                    effect(dim, "fox:te_respingo", up(target.location, 0.1), 1)
                }
            }
            yield 1
        }
    },
})
