import * as mc from "@minecraft/server"
import { inShukaku } from "../../ninja/shukakuBody.js"
import { clash } from "../clash.js"
import { targetsIn, groundAt, up, damageOf, distanceBetween, effect, shove, grabStopped, hurt, frontOf, yawOf, paralyze, normalize, canHurt, aimPoint, ignite, register, sound, addVec, shakeCamera } from "./base.js"
import { fail } from "../../ninja/text.js"

// Raiton: os raios são desenhados ponto a ponto, então nunca saem iguais.
const randomBetween = (a, b) => a + Math.random() * (b - a)
const chestOf = target => up(target.location, 0.9)

function stroke(dim, a, b, thickness) {
    const d = addVec(b, a, -1), scaleSize = Math.hypot(d.x, d.y, d.z)
    if (scaleSize < 0.01) return
    const vars = new mc.MolangVariableMap()
    vars.setFloat("variable.tam", scaleSize / 2)
    vars.setFloat("variable.esp", thickness)
    vars.setFloat("variable.dx", d.x / scaleSize)
    vars.setFloat("variable.dy", d.y / scaleSize)
    vars.setFloat("variable.dz", d.z / scaleSize)
    const middle = addVec(a, d, 0.5)
    for (const name of ["fox:ra_traco_luz", "fox:ra_traco"]) try { dim.spawnParticle(name, middle, vars) } catch { } // chunk não carregado
}

/** Raio em zigue-zague de um ponto a outro. thickness: largura; deviation: quanto entorta; branches: chance de cada ponto soltar um galho */
function lightningBolt(dim, from, until, { thickness = 0.3, deviation = 0.16, branches = 0.2 } = {}) {
    const total = distanceBetween(from, until), parts = Math.max(3, Math.min(16, Math.round(total / 1.6)))
    const bent = Math.min(3, total * deviation / Math.sqrt(parts) * 1.6)
    let before = from
    for (let i = 1; i <= parts; i++) {
        const f = i / parts, letGo = i === parts ? 0 : bent
        const point = addVec(from, addVec(until, from, -1), f)
        for (const axis of ["x", "y", "z"]) point[axis] += randomBetween(-letGo, letGo)
        stroke(dim, before, point, thickness)
        if (Math.random() < branches) {
            const heading = normalize(addVec(point, before, -1)), branch = total / parts * randomBetween(1, 2)
            const tip = addVec(point, normalize({ x: heading.x + randomBetween(-0.9, 0.9), y: heading.y + randomBetween(-0.9, 0.9), z: heading.z + randomBetween(-0.9, 0.9) }), branch)
            stroke(dim, point, tip, thickness * 0.55)
        }
        before = point
    }
}

// Choque no corpo: faíscas, pulso de luz e, nos que atordoam, pés travados
function electrocute(target, stunTicks = 0) {
    const dim = target.dimension, bodyPos = chestOf(target)
    effect(dim, "fox:ra_arco", bodyPos, 1.2)
    effect(dim, "fox:ra_luz", bodyPos, 1)
    effect(dim, "fox:ra_chispa", bodyPos, 0.8)
    paralyze(target, stunTicks)
}

//-----------------CHIDORI------------------------//
// Segue o rasengan: fica na mão por 15 s e gasta no primeiro golpe. Em vez de lançar longe, trava o alvo e dá muito dano;
// se o golpe for matar, a mão atravessa o peito da vítima antes de ela cair.
const CHIDORI = { damage: 10, ticks: 300, stunTicks: 10, speed: 2 }
const CHIDORI_ITEM = "fox:raiton_garra"
const hits = new Map() // id do jogador com o punho carregado -> alvo atingido, ou undefined

const releaseChidori = player => {
    hits.delete(player.id)
    if (!player.isValid()) return
    // "none" aqui pode ser a marca do próprio chidori que ainda não valeu; só não mexe em outro ataque
    if (["garra", "none"].includes(String(player.getProperty("fox:attacks")))) player.setProperty("fox:attacks", "none")
    player.removeEffect("speed")
}

register({
    item: "raiton_garra",
    settings: { damage: [CHIDORI, "damage"], hold_duration_seconds: [CHIDORI, "ticks", { min: 0.5, max: 60, x: 20 }],
        running_speed_level: [CHIDORI, "speed", { max: 20, integer: true }] },
    cost: 40, cooldown: 15, cooldownAtEnd: true, gesture: "garra",
    *execute(player) {
        try {
            player.setProperty("fox:attacks", "garra")
            hits.set(player.id, undefined)
            const start = player.dimension
            sound(start, "item.trident.thunder", player.location, 1.5, 1.6)
            effect(start, "fox:ra_onda", up(player.location, 0.15), 2)
            effect(start, "fox:ra_clarao", up(player.location, 0.9), 1)
            for (let t = 0; t < CHIDORI.ticks; t++) {
                // o choque com um rasengan gastou. setProperty só vale no tick seguinte: conferir antes disso desligaria o chidori ao nascer
                if (t > 2 && player.getProperty("fox:attacks") !== "garra") return
                const target = hits.get(player.id)
                if (target) {
                    if (canHurt(target, player) && !grabStopped(player, target, CHIDORI.damage)) yield* (willBeLethal(player, target) ? pierce(player, target) : discharge(player, target))
                    return
                }
                const dim = player.dimension, front = frontOf(player)
                const hand = addVec(addVec(up(player.location, 0.75), front, 0.25), { x: -front.z, y: 0, z: front.x }, 0.45)
                rings(dim, hand, front, t)
                if (t % 14 === 0) sound(dim, "random.fizz", hand, 0.6, 1.6)
                if (t % 20 === 0) player.addEffect("speed", 30, { amplifier: CHIDORI.speed, showParticles: false })
                if (t % 2 === 0) effect(dim, "fox:ra_chispa", hand, 0.25)
                if (t % 4 === 0) { // descargas da mão até o chão, que riscam o caminho
                    const y = groundAt(dim, hand, 1, 3)
                    if (y !== undefined) lightningBolt(dim, hand, { x: hand.x + randomBetween(-1.2, 1.2), y: y + 0.05, z: hand.z + randomBetween(-1.2, 1.2) }, { thickness: 0.09, deviation: 0.3, branches: 0.25 })
                }
                yield 1
            }
        } finally {
            releaseChidori(player)
        }
    },
})

// Dois anéis de raio inclinados que giram em volta do punho, em sentidos opostos
function rings(dim, hand, front, t) {
    const side = { x: -front.z, y: 0, z: front.x }
    for (const k of [-1, 1]) {
        const point = a => up(addVec(addVec(hand, side, Math.cos(a) * 0.42), front, Math.sin(a) * 0.42), Math.sin(a + t * 0.12) * 0.24 * k)
        const a = t * 0.9 * k
        stroke(dim, point(a), point(a + 0.8), 0.07)
        stroke(dim, point(a + 0.8), point(a + 1.6), 0.07)
    }
}

function* discharge(player, target) {
    const dim = target.dimension, front = frontOf(player)
    // o jogo ignora golpes a menos de 10 ticks do soco: nesse tempo a corrente trava o alvo
    for (let t = 0; t < CHIDORI.stunTicks; t++) {
        if (!canHurt(target, player)) return
        const bodyPos = chestOf(target)
        paralyze(target, 3)
        effect(dim, "fox:ra_arco", bodyPos, 1.1 + t * 0.12)
        effect(dim, "fox:ra_luz", bodyPos, 1.2 + t * 0.1)
        if (t % 2 === 0) lightningBolt(dim, bodyPos, addVec(bodyPos, normalize({ x: front.x + randomBetween(-0.5, 0.5), y: randomBetween(-0.3, 0.5), z: front.z + randomBetween(-0.5, 0.5) }), 3.5), { thickness: 0.2, branches: 0.3 })
        if (t % 3 === 0) sound(dim, "random.fizz", bodyPos, 1.2, 1.9)
        yield 1
    }
    const bodyPos = chestOf(target)
    hurt(player, target, CHIDORI.damage)
    electrocute(target)
    effect(dim, "fox:ra_clarao", bodyPos, 0.7)
    effect(dim, "fox:ra_chispa", bodyPos, 2.6)
    effect(dim, "fox:ra_onda", { ...bodyPos, y: target.location.y + 0.15 }, 2)
    sound(dim, "ambient.weather.lightning.impact", bodyPos, 2, 1.3)
    sound(dim, "item.trident.thunder", bodyPos, 2, 1.2)
    shakeCamera(player, 0.9, 0.4)
}

const ARMOR_PIECES = ["Head", "Chest", "Legs", "Feet"]
const ARMOR_POINTS = { leather: [1, 3, 2, 1], golden: [2, 5, 3, 1], chainmail: [2, 5, 4, 1], iron: [2, 6, 5, 2], turtle: [2, 0, 0, 0], diamond: [3, 8, 6, 3], netherite: [3, 8, 6, 3] }

// Quanto do dano passa pela armadura e pelos efeitos do alvo (0 a 1). Na dúvida, conta a menos
function throughDefense(target) {
    const resistance = target.getEffect("resistance")
    let passes = Math.max(0, 1 - (resistance ? (resistance.amplifier + 1) * 0.2 : 0))
    const armor = target.getComponent("minecraft:equippable")
    if (!armor) return passes
    let points = 0, protection = 0
    ARMOR_PIECES.forEach((name, i) => {
        const item = armor.getEquipment(/** @type {mc.EquipmentSlot} */ (name))
        if (!item) return
        points += ARMOR_POINTS[item.typeId.replace("minecraft:", "").split("_")[0]]?.[i] ?? 0
        protection += item.getComponent("minecraft:enchantable")?.getEnchantment("protection")?.level ?? 0
    })
    return passes * (1 - Math.min(0.8, points * 0.04)) * (1 - Math.min(0.8, protection * 0.04))
}

// Quem tem corpo de gente. Para incluir um mob de addon, dê a ele a família "humanoide"
const HUMANOIDS = new Set(["player", "zombie", "husk", "drowned", "zombie_villager", "zombie_villager_v2", "zombie_pigman", "skeleton", "stray",
    "bogged", "parched", "wither_skeleton", "villager", "villager_v2", "wandering_trader", "witch", "pillager", "vindicator", "evocation_illager",
    "piglin", "piglin_brute"].map(id => `minecraft:${id}`))
const isHumanoid = target => HUMANOIDS.has(target.typeId) || target.matches({ families: ["humanoide"] })

// A cena só acontece com humanoides de tamanho normal: os outros, e os filhotes, levam o golpe comum
function willBeLethal(player, target) {
    const height = target.getHeadLocation().y - target.location.y
    if (!isHumanoid(target) || height < 1 || height > 2.6) return false
    if (target instanceof mc.Player) {
        if (target.getGameMode() === mc.GameMode.creative || target.getProperty("fox:modes") === "susanoop" || inShukaku(target)) return false
        const armor = target.getComponent("minecraft:equippable")
        if (["Mainhand", "Offhand"].some(hand => armor?.getEquipment(/** @type {mc.EquipmentSlot} */ (hand))?.typeId === "minecraft:totem_of_undying")) return false
    }
    const absorption = target.getEffect("absorption"), extra = absorption ? (absorption.amplifier + 1) * 4 : 0
    return damageOf(player, CHIDORI.damage) * throughDefense(target) >= target.getComponent("minecraft:health").currentValue + extra
}

// Trava os comandos do jogador (andar, pular, agachar e olhar); em bichos não faz nada.
function lockControls(who, caught) {
    if (!(who instanceof mc.Player) || !who.isValid()) return
    who.inputPermissions.movementEnabled = !caught
    who.inputPermissions.cameraEnabled = !caught
    if (!caught) return
    who.removeEffect("speed")
}

// Câmera de lado, que mostra os dois de perfil. Fica à direita de quem ataca, onde está o braço do golpe;
// se houver parede, usa o lado com mais espaço
const CAMERA = { farAway: 3.6, near: 2.9, height: 1.35, arrival: 0.25, afterLoad: 14 }
function cameraSide(dim, middle, side) {
    const free = sideSign => {
        const dir = { x: side.x * sideSign, y: 0, z: side.z * sideSign }
        const wall = dim.getBlockFromRay(middle, dir, { maxDistance: CAMERA.farAway + 0.5, includePassableBlocks: false })
        if (!wall) return CAMERA.farAway
        // até a face do bloco, com uma folga para a câmera não entrar nele
        const { x, z } = addVec(wall.block.location, wall.faceLocation)
        return Math.max(0.8, Math.hypot(x - middle.x, z - middle.z) - 0.4)
    }
    const rightSide = free(1), leftSide = rightSide < CAMERA.near ? free(-1) : 0
    return rightSide >= leftSide ? { sideSign: 1, spacing: rightSide } : { sideSign: -1, spacing: leftSide }
}
function film(who, where, middle, seconds) {
    if (!(who instanceof mc.Player) || !who.isValid()) return
    try {
        who.camera.setCamera("minecraft:free", { location: where, facingLocation: middle, easeOptions: { easeTime: seconds, easeType: mc.EasingType.OutCubic } })
    } catch (error) {
        console.warn(`[chidori] camera: ${error}`)
    }
}
function releaseCamera(who) {
    if (who instanceof mc.Player && who.isValid()) try { who.camera.clear() } catch { }
}

// Golpe letal: avança, a mão entra pelo peito e sai pelas costas, segura um instante e só então a vítima cai
const LETHAL = { enters: 5, pullOut: 34, ended: 40, distanceBetween: 0.6, side: 0.26 }
function* pierce(player, target) {
    const dim = target.dimension, d = addVec(target.location, player.location, -1)
    const front = Math.hypot(d.x, d.z) > 0.05 ? normalize({ ...d, y: 0 }) : frontOf(player)
    const side = { x: -front.z, y: 0, z: front.x } // à direita de quem ataca
    const spot = { ...target.location }, height = Math.min(1.25, (target.getHeadLocation().y - spot.y) * 0.8)
    const backPos = addVec(up(spot, height), front, 0.3), yaw = yawOf(front)
    const pos = addVec(addVec(spot, front, -LETHAL.distanceBetween), side, -LETHAL.side)
    const middle = up(addVec(spot, front, -LETHAL.distanceBetween / 2), 1.1)
    const { sideSign, spacing } = cameraSide(dim, middle, side)
    const camera = farAway => ({ ...addVec(middle, side, Math.min(farAway, spacing) * sideSign), y: spot.y + CAMERA.height })
    try {
        lockControls(player, true)
        lockControls(target, true)
        player.tryTeleport(pos, { rotation: { x: 0, y: yaw }, checkForBlocks: true })
        player.playAnimation("animation.jutsu.atravessar", { blendOutTime: 0.2 })
        for (const who of [player, target]) film(who, camera(CAMERA.farAway), middle, CAMERA.arrival)
        for (let t = 0; t < LETHAL.ended; t++) {
            if (!canHurt(target, player) || target.getComponent("minecraft:health").currentValue <= 0) return
            // bichos continuariam andando; jogadores já estão presos, e puxá-los sempre faria a tela tremer
            if (t === 0 || !(target instanceof mc.Player)) target.tryTeleport(spot, { rotation: { x: 0, y: yawOf({ x: -front.x, y: 0, z: -front.z }) } })
            if (t === 0) target.playAnimation("animation.jutsu.atravessado", { blendOutTime: 0.1 })
            if (t % 10 === 0) target.addEffect("weakness", 20, { amplifier: 9, showParticles: false }) // não revida
            // depois do impacto a câmera se aproxima devagar
            if (t === LETHAL.enters + 3) for (const who of [player, target]) film(who, camera(CAMERA.near), middle, 1.3)
            if (t < LETHAL.enters) effect(dim, "fox:ra_chispa", addVec(up(spot, height), front, -0.5), 0.4)
            if (t === LETHAL.enters) {
                effect(dim, "fox:ra_clarao", backPos, 0.45)
                effect(dim, "fox:ra_chispa", backPos, 2.2)
                sound(dim, "ambient.weather.lightning.impact", backPos, 2, 1.5)
                sound(dim, "item.trident.thunder", backPos, 2, 1.3)
                shakeCamera(player, 0.9, 0.35)
                // os raios saem pelas costas, na direção do golpe
                for (let i = 0; i < 6; i++) lightningBolt(dim, backPos, addVec(backPos, normalize({ x: front.x + randomBetween(-0.45, 0.45), y: randomBetween(-0.25, 0.35), z: front.z + randomBetween(-0.45, 0.45) }), randomBetween(2.5, 4.5)), { thickness: 0.16, branches: 0.35 })
            }
            if (t > LETHAL.enters && t < LETHAL.pullOut) { // a mão continua acesa do outro lado
                if (t % 2 === 0) effect(dim, "fox:ra_arco", backPos, 0.45)
                if (t % 3 === 0) effect(dim, "fox:ra_luz", backPos, 0.5)
                if (t % 5 === 0) lightningBolt(dim, backPos, addVec(backPos, normalize({ x: front.x + randomBetween(-0.9, 0.9), y: randomBetween(-0.8, 0.5), z: front.z + randomBetween(-0.9, 0.9) }), randomBetween(0.8, 1.6)), { thickness: 0.07, branches: 0.3 })
                if (t % 7 === 0) sound(dim, "random.fizz", backPos, 0.8, 1.8)
            }
            if (t === LETHAL.pullOut) { // puxa a mão de volta
                effect(dim, "fox:ra_chispa", up(spot, height), 1.2)
                sound(dim, "random.fizz", backPos, 1.2, 1.3)
            }
            yield 1
        }
        // a vida pode ter subido durante a cena (regeneração): o golpe já estava decidido
        hurt(player, target, CHIDORI.damage * 10)
        yield CAMERA.afterLoad // a vítima cai antes de a câmera voltar
    } finally {
        for (const who of [player, target]) {
            lockControls(who, false)
            releaseCamera(who)
        }
    }
}

mc.world.afterEvents.entityHitEntity.subscribe(({ damagingEntity, hitEntity }) => {
    if (clash(damagingEntity, hitEntity)) return
    if (!hits.has(damagingEntity.id) || hits.get(damagingEntity.id)) return
    const hand = damagingEntity.getComponent("minecraft:inventory")?.container?.getItem(/** @type {mc.Player} */ (damagingEntity).selectedSlotIndex)
    if (hand?.typeId === CHIDORI_ITEM && canHurt(hitEntity, damagingEntity)) hits.set(damagingEntity.id, hitEntity)
})
// saiu do mundo com ele na mão
mc.world.afterEvents.playerSpawn.subscribe(({ player }) => {
    if (player.getProperty("fox:attacks") === "garra" && !hits.has(player.id)) player.setProperty("fox:attacks", "none")
    lockControls(player, false) // caiu ou saiu no meio do golpe letal
    releaseCamera(player)
})

//-----------------CHIDORI NAGASHI------------------------//
// Descarga para todos os lados: fere, trava e continua enquanto dura
const CURRENT = { damage: 1, radius: 7.5, ticks: 45, stunTicks: 30 }
register({
    item: "raiton_mare",
    settings: { damage_per_shock: [CURRENT, "damage"], radius: [CURRENT, "radius", { min: 1, max: 25 }], duration_seconds: [CURRENT, "ticks", { min: 0.5, max: 60, x: 20 }],
        stun_seconds: [CURRENT, "stunTicks", { max: 30, x: 20 }] },
    cost: 35, cooldown: 10, gesture: "chao",
    *execute(player) {
        yield 2
        sound(player.dimension, "item.trident.thunder", player.location, 2, 1.4)
        shakeCamera(player, 0.5, 1.5)
        for (let t = 0; t < CURRENT.ticks; t++) {
            const dim = player.dimension, center = up(player.location, 0.9)
            const targets = targetsIn(player, dim, center, CURRENT.radius)
            for (let i = 0; i < 3; i++) { // corre pelo chão
                const a = Math.random() * Math.PI * 2, r = CURRENT.radius * Math.sqrt(randomBetween(0.25, 1))
                const point = { x: center.x + Math.cos(a) * r, y: center.y, z: center.z + Math.sin(a) * r }, y = groundAt(dim, point, 2, 4)
                if (y === undefined) continue
                lightningBolt(dim, center, { ...point, y: y + 0.1 }, { thickness: 0.2, branches: 0.3 })
                if (i === 0) effect(dim, "fox:ra_chispa", { ...point, y: y + 0.15 }, 0.5)
            }
            if (targets.length) lightningBolt(dim, center, chestOf(targets[t % targets.length]), { thickness: 0.32, branches: 0.25 })
            effect(dim, "fox:ra_arco", center, 1.7)
            effect(dim, "fox:ra_luz", center, 1.8)
            if (t % 9 === 0) effect(dim, "fox:ra_onda", { ...center, y: player.location.y + 0.15 }, CURRENT.radius * 0.5)
            if (t % 4 === 0) sound(dim, "random.fizz", center, 0.8, randomBetween(1.4, 2))
            if (t % 11 === 0) {
                sound(dim, "random.fizz", center, 1.2, 1.6)
                for (const target of targets) {
                    hurt(player, target, CURRENT.damage)
                    electrocute(target, CURRENT.stunTicks)
                }
            }
            yield 1
        }
    },
})

//-----------------GIAN------------------------//
// Lança de raio que atravessa todos na linha e salta para quem estiver perto do último
const SPEAR = { damage: 6, chainDamage: 3, chains: 3, chainReach: 8, reach: 42, radius: 1.3 }
register({
    item: "raiton_lanca",
    settings: { damage: [SPEAR, "damage"], chain_damage: [SPEAR, "chainDamage"], chain_count: [SPEAR, "chains", { max: 30, integer: true }],
        range: [SPEAR, "reach", { min: 2, max: 100 }] },
    cost: 45, cooldown: 8, breath: 18,
    *execute(player) {
        const dim = player.dimension
        const mouth = () => addVec(player.getHeadLocation(), player.getViewDirection(), 1.1)
        sound(dim, "beacon.activate", player.location, 1.5, 1.8)
        for (let t = 0; t < 12; t += 2) {
            effect(dim, "fox:ra_arco", mouth(), 0.3 + t * 0.06)
            effect(dim, "fox:ra_luz", mouth(), 0.3 + t * 0.06)
            yield 2
        }
        const origin = mouth(), dir = player.getViewDirection()
        const wall = dim.getBlockFromRay(origin, dir, { maxDistance: SPEAR.reach, includePassableBlocks: false })
        const farAway = wall ? distanceBetween(origin, addVec(wall.block.location, { x: 0.5, y: 0.5, z: 0.5 })) : SPEAR.reach
        const ended = addVec(origin, dir, farAway), hitTargets = new Map()
        for (const { entity } of dim.getEntitiesFromRay(origin, dir, { maxDistance: farAway })) if (canHurt(entity, player)) hitTargets.set(entity.id, entity)
        for (let d = 1; d < farAway; d += 2) for (const target of targetsIn(player, dim, addVec(origin, dir, d), SPEAR.radius)) hitTargets.set(target.id, target)

        sound(dim, "ambient.weather.lightning.impact", origin, 3, 1.1)
        sound(dim, "item.trident.thunder", ended, 3, 1)
        shakeCamera(player, 1, 0.4)
        effect(dim, "fox:ra_clarao", origin, 1.6)
        effect(dim, "fox:ra_clarao", ended, 3)
        effect(dim, "fox:ra_chispa", ended, 2.5)
        for (const target of hitTargets.values()) {
            hurt(player, target, SPEAR.damage)
            electrocute(target)
            shove(target, frontOf(player), 0.6, 0.2)
        }
        // salta do último atingido (ou da ponta) para outros
        const links = [[origin, ended]]
        let tip = [...hitTargets.values()].pop()
        let from = tip ? chestOf(tip) : ended
        for (let i = 0; i < SPEAR.chains; i++) {
            const nextOne = targetsIn(player, dim, from, SPEAR.chainReach).filter(target => !hitTargets.has(target.id))
                .sort((a, b) => distanceBetween(chestOf(a), from) - distanceBetween(chestOf(b), from))[0]
            if (!nextOne) break
            hitTargets.set(nextOne.id, nextOne)
            links.push([from, chestOf(nextOne)])
            from = chestOf(nextOne)
            hurt(player, nextOne, SPEAR.chainDamage)
            electrocute(nextOne)
        }
        for (let t = 0; t < 9; t++) { // o raio treme no ar antes de sumir
            const strength = 1 - t / 11
            links.forEach(([a, b], i) => lightningBolt(dim, a, b, { thickness: (i ? 0.3 : 0.6) * strength, deviation: 0.07, branches: i ? 0.2 : 0.45 }))
            if (t < 5) lightningBolt(dim, origin, ended, { thickness: 0.3 * strength, deviation: 0.14, branches: 0.3 })
            yield 1
        }
    },
})

//-----------------KIRIN------------------------//
// Chama a tempestade e derruba uma serpente de raio do céu sobre a mira. Precisa de céu aberto
const THUNDER_BEAST = { damage: 14, edgeDamage: 5, radius: 11, reach: 55, height: 46, charge: 56, speed: 3.6, stunTicks: 80, burnSeconds: 2 }
register({
    item: "raiton_serpente",
    settings: { damage: [THUNDER_BEAST, "damage"], edge_damage: [THUNDER_BEAST, "edgeDamage"], radius: [THUNDER_BEAST, "radius", { min: 1, max: 40 }], range: [THUNDER_BEAST, "reach", { min: 2, max: 100 }],
        stun_seconds: [THUNDER_BEAST, "stunTicks", { max: 30, x: 20 }] },
    cost: 80, cooldown: 45, gesture: "tempestade",
    prepare(player) {
        const aim = aimPoint(player, THUNDER_BEAST.reach), dim = player.dimension, y = groundAt(dim, aim, 1.5, 40)
        if (y === undefined) return fail("aim_ground")
        const ground = { ...aim, y }
        return dim.getBlockFromRay(up(ground, 1), { x: 0, y: 1, z: 0 }, { maxDistance: THUNDER_BEAST.height, includePassableBlocks: false })
            ? fail("aim_open_sky") : { ground, sky: up(ground, THUNDER_BEAST.height) }
    },
    *execute(player, { ground, sky }) {
        const dim = player.dimension
        const inSky = radius => ({ x: sky.x + randomBetween(-radius, radius), y: sky.y + randomBetween(-2, 3), z: sky.z + randomBetween(-radius, radius) })
        let beast
        try {
            sound(dim, "ambient.weather.thunder", player.location, 5, 0.6)
            for (let t = 0; t < THUNDER_BEAST.charge; t++) {
                const f = t / THUNDER_BEAST.charge
                if (t % 4 === 0) effect(dim, "fox:ra_nuvem", inSky(6), 9)
                if (t % 3 === 0) lightningBolt(dim, inSky(14), inSky(14), { thickness: 0.5 + f * 0.5, branches: 0.4 })
                if (t % 6 === 0) effect(dim, "fox:ra_luz", inSky(8), 6 + f * 8)
                if (t % 5 === 0) lightningBolt(dim, up(player.location, 2.2), up(player.location, randomBetween(9, 16)), { thickness: 0.25, branches: 0.4 })
                if (t % 10 === 0) effect(dim, "fox:ra_onda", up(ground, 0.15), 2 + f * 4) // onde vai cair
                if (t % 14 === 0) {
                    sound(dim, "ambient.weather.thunder", sky, 6, randomBetween(0.7, 1.1))
                    shakeCamera(player, 0.3 + f * 0.6, 0.8)
                }
                if (t === THUNDER_BEAST.charge - 22) { // a cabeça sai das nuvens
                    beast = dim.spawnEntity("fox:serpente_raio", sky)
                    beast.setProperty("fox:inclinacao", -35)
                    beast.setProperty("fox:lancado", true)
                    sound(dim, "mob.enderdragon.growl", sky, 8, 1.3)
                }
                if (beast?.isValid()) {
                    const a = t * 0.24, lap = { x: Math.cos(a), y: 0, z: Math.sin(a) }
                    beast.teleport(addVec(sky, lap, 7), { rotation: { x: 0, y: yawOf({ x: -lap.z, y: 0, z: lap.x }) } })
                    effect(dim, "fox:ra_luz", beast.location, 6)
                    lightningBolt(dim, beast.location, inSky(10), { thickness: 0.5, branches: 0.4 })
                }
                yield 1
            }
            // mergulho
            const from = beast?.isValid() ? { ...beast.location } : sky, heading = normalize(addVec(ground, from, -1)), total = distanceBetween(from, ground)
            if (beast?.isValid()) beast.setProperty("fox:inclinacao", Math.max(-90, Math.asin(heading.y) * 180 / Math.PI))
            sound(dim, "mob.enderdragon.growl", ground, 6, 1)
            for (let d = 0; d < total; d += THUNDER_BEAST.speed) {
                const p = addVec(from, heading, d)
                if (beast?.isValid()) beast.teleport(p, { rotation: { x: 0, y: yawOf(heading) } })
                lightningBolt(dim, from, p, { thickness: 0.9, deviation: 0.1, branches: 0.4 })
                effect(dim, "fox:ra_luz", p, 5)
                effect(dim, "fox:ra_chispa", p, 2)
                yield 1
            }
            if (beast?.isValid()) beast.remove()
            yield* impact(player, dim, ground, sky)
        } finally {
            if (beast?.isValid()) beast.remove()
        }
    },
})

function* impact(player, dim, ground, sky) {
    const center = up(ground, 1)
    sound(dim, "ambient.weather.lightning.impact", center, 8, 0.6)
    sound(dim, "ambient.weather.thunder", center, 8, 0.9)
    sound(dim, "random.explode", center, 6, 0.7)
    shakeCamera(player, 2.6, 1.4)
    effect(dim, "fox:ra_clarao", center, 13)
    effect(dim, "fox:ra_chispa", center, 6)
    effect(dim, "fox:bj_pedras", ground, 6)
    effect(dim, "fox:ex_poeira", up(ground, 0.2), 6)
    for (const target of targetsIn(player, dim, center, THUNDER_BEAST.radius)) {
        const near = 1 - Math.min(1, distanceBetween(chestOf(target), center) / THUNDER_BEAST.radius)
        hurt(player, target, THUNDER_BEAST.edgeDamage + (THUNDER_BEAST.damage - THUNDER_BEAST.edgeDamage) * Math.min(1, near * 1.6))
        electrocute(target, THUNDER_BEAST.stunTicks)
        ignite(target, THUNDER_BEAST.burnSeconds)
        shove(target, normalize({ ...addVec(target.location, ground, -1), y: 0 }), 1.8, 0.6)
    }
    for (let t = 0; t < 16; t++) { // a coluna de raios se apaga, com descargas correndo pelo chão
        const strength = 1 - t / 18
        for (let i = 0; i < (t < 8 ? 2 : 1); i++) lightningBolt(dim, sky, ground, { thickness: 1.5 * strength, deviation: 0.12, branches: 0.45 })
        for (let i = 0; i < 3; i++) {
            const a = Math.random() * Math.PI * 2, r = THUNDER_BEAST.radius * randomBetween(0.5, 1.1)
            lightningBolt(dim, up(ground, 0.4), { x: ground.x + Math.cos(a) * r, y: ground.y + randomBetween(0.1, 1.5), z: ground.z + Math.sin(a) * r }, { thickness: 0.45 * strength, branches: 0.35 })
        }
        if (t % 4 === 0) effect(dim, "fox:ra_onda", up(ground, 0.15 + t * 0.1), THUNDER_BEAST.radius * 0.8)
        effect(dim, "fox:ra_luz", center, 7 * strength)
        yield 1
    }
}
