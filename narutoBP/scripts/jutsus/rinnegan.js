import * as mc from "@minecraft/server"
import { blockRecharge, chakraDownRate } from "../chakra.js"
import { digUpBlock, devastate, dustBlast, throwDebris, flyTo } from "./destruction.js"
import { targetsIn, groundAt, up, distanceBetween, effect, force, shove, hurt, frontOf, normalize, canHurt, aimPoint, register, sound, addVec, shakeCamera, spendMore, overpower } from "./elements/base.js"
import { jutsuInfo, startAbsorbing, stopAbsorbing } from "../ninja/absorb.js"
import { hasRinnegan } from "../ninja/playerData.js"
import { bodyOf, carry, heightOf, isGiant, launch, widthOf } from "../ninja/strength.js"
import { fail, msg, t as text } from "../ninja/text.js"

// Caminho Deva: atração, repulsão e núcleo gravitacional. Só funcionam com o rinnegan ativo.
const NO_RINNEGAN = fail("no_rinnegan")
const scaleUp = (v, n) => ({ x: v.x * n, y: v.y * n, z: v.z * n })
const middleOf = target => isGiant(target) ? heightOf(target) / 2 : 0.9
const chestOf = target => up(target.location, middleOf(target))

// Itens caídos e projéteis não têm vida e são movidos por impulso
function boost(entity, v) {
    try {
        entity.clearVelocity()
        entity.applyImpulse(v)
    } catch { }
}

// Puxa na direção de um ponto. Com push = shove, quem resiste a empurrões não sai do lugar (é o do Kamui)
export function pull(target, toward, strength, climb = 0.12, push = shove) {
    const d = addVec(toward, target.location, -1), farAway = Math.hypot(d.x, d.z)
    const straight = farAway > 0.05 ? { x: d.x / farAway, z: d.z / farAway } : { x: 0, z: 0 }
    push(target, straight, Math.min(strength, farAway * 0.35), Math.max(-0.6, Math.min(0.9, d.y * climb)))
}
// O dos jutsus do Rinnegan: ninguém resiste, e os fortes cobram mais chakra
const drag = (player, target, toward, strength, climb) => pull(target, toward, strength, climb, (...push) => force(player, ...push))

//-----------------BANSHOU TEN'IN------------------------//
const PULL = { damage: 2, reach: 28, spread: 0.93, targets: 6, ticks: 34 }

// Quem está perto da linha da mira, do mais centralizado para o menos
function inSight(player) {
    const eyes = player.getHeadLocation(), aim = player.getViewDirection(), dim = player.dimension
    return targetsIn(player, dim, eyes, PULL.reach).map(target => {
        const d = addVec(chestOf(target), eyes, -1)
        if (isGiant(target)) { // vale mirar em qualquer altura do corpo
            const feet = target.location.y - eyes.y
            d.y = Math.max(feet + 0.5, Math.min(feet + heightOf(target), aim.y / (Math.hypot(aim.x, aim.z) || 1) * Math.hypot(d.x, d.z)))
        }
        const farAway = Math.hypot(d.x, d.y, d.z), dir = normalize(d)
        return { target, farAway, dir, center: dir.x * aim.x + dir.y * aim.y + dir.z * aim.z }
    }).filter(({ center, farAway, dir }) => center > PULL.spread
        && !dim.getBlockFromRay(eyes, dir, { maxDistance: Math.max(0.1, farAway - 0.8), includePassableBlocks: false }))
        .sort((a, b) => b.center - a.center).slice(0, PULL.targets).map(({ target }) => target)
}

register({
    item: "rin_bansho",
    settings: { damage: [PULL, "damage"], range: [PULL, "reach", { min: 3, max: 60 }], target_count: [PULL, "targets", { min: 1, max: 40, integer: true }] },
    cost: 20, cooldown: 4, noSeals: true, gesture: "atrair",
    prepare(player) {
        if (!hasRinnegan(player)) return NO_RINNEGAN
        const targets = inSight(player)
        return targets.length ? targets : fail("aim_someone")
    },
    *execute(player, targets) {
        const dim = player.dimension, incoming = new Set(targets)
        yield 5
        sound(dim, "respawn_anchor.charge", player.location, 2, 0.6)
        sound(dim, "mob.enderdragon.flap", player.location, 1.5, 0.6)
        for (const target of targets) if (target.isValid()) effect(dim, "fox:rin_onda", chestOf(target), 1)
        for (const item of dim.getEntities({ type: "minecraft:item", location: player.location, maxDistance: 14 })) {
            boost(item, scaleUp(normalize(addVec(player.location, item.location, -1)), 0.9))
        }
        for (let t = 0; t < PULL.ticks && incoming.size; t += 2) {
            const hand = addVec(up(player.location, 1.2), frontOf(player), 1.4)
            if (t % 4 === 0) effect(dim, "fox:rin_sugar", hand, 1)
            for (const target of incoming) {
                if (!canHurt(target, player)) { incoming.delete(target); continue }
                const bodyPos = chestOf(target)
                effect(dim, "fox:rin_traco", bodyPos, 1, normalize(addVec(hand, bodyPos, -1)))
                // um gigante para com o corpo encostado em quem puxou
                if (Math.hypot(bodyPos.x - hand.x, bodyPos.z - hand.z, isGiant(target) ? 0 : bodyPos.y - hand.y) > (isGiant(target) ? widthOf(target) / 2 + 2 : 2.4)) { drag(player, target, isGiant(target) ? { ...hand, y: target.location.y } : addVec(hand, { x: 0, y: -0.9, z: 0 }), 2.2); continue }
                incoming.delete(target)
                hurt(player, target, PULL.damage)
                shove(target, { x: 0, z: 0 }, 0, 0.1)
                effect(dim, "fox:rin_onda", bodyPos, 1.4)
                sound(dim, "random.explode", bodyPos, 0.6, 1.6)
            }
            yield 2
        }
    },
})

//-----------------SEGURAR------------------------//
const command = (player, text) => { try { player.runCommand(text) } catch { } }
const walk = (player, allowed) => command(player, `inputpermission set @s movement ${allowed ? "enabled" : "disabled"}`)
const setPose = (player, pose) => { if (player.isValid()) player.setProperty("fox:pose", pose) }
const randomBetween = (a, b) => a + Math.random() * (b - a)

// Gasta chakra enquanto o botão está apertado. false = acabou
function sustain(player, t, perSecond) {
    if (t % 20 !== 19) return true
    if (player.getProperty("fox:chakra") <= perSecond) return false
    spendMore(player, perSecond)
    return true
}
// Toque ou segurado? Segurar paga o resto do custo; sem chakra para isso, sai a versão rápida.
// O toque é mais fraco, barato e rápido, e nunca estraga o cenário.
function heldLongEnough(player, pressed, extra, quickCooldown) {
    if (pressed.holding() && player.getProperty("fox:chakra") > extra) {
        spendMore(player, extra)
        return true
    }
    pressed.letGo = true
    pressed.cooldown = quickCooldown
    return false
}
const chargeMeter = (player, name, charge) => {
    const full = Math.min(20, Math.round(charge * 20))
    const beyond = charge > 1 ? ` §d${Math.round(charge * 100)}%` : "" // o Chibaku Tensei passa da barra cheia
    player.onScreenDisplay.setActionBar(`§d${name} §5${"|".repeat(full)}§8${"|".repeat(20 - full)}${beyond}`)
}

// Queda lenta só até tocar o chão: o efeito é curto e vai sendo renovado. ready: false enquanto o chão ainda está se abrindo
const SOFT_LANDING = { every: 5, effect: 15, settle: 10, max: 700 } // ticks
function softLanding(player, ready = () => true) {
    let t = 0, since = 0
    const id = mc.system.runInterval(() => {
        since = ready() ? since + SOFT_LANDING.every : 0
        const landed = since > SOFT_LANDING.settle && player.isValid() && (player.isOnGround || player.isInWater || player.isFlying)
        if (!player.isValid() || landed || (t += SOFT_LANDING.every) > SOFT_LANDING.max) return mc.system.clearRun(id)
        player.addEffect("slow_falling", SOFT_LANDING.effect, { showParticles: false })
    }, SOFT_LANDING.every)
    player.addEffect("slow_falling", SOFT_LANDING.effect, { showParticles: false })
}

// Sair do mundo no meio não pode deixar o jogador preso ou na pose
mc.world.afterEvents.playerSpawn.subscribe(({ player }) => {
    if (player.getProperty("fox:pose") === "none") return
    setPose(player, "none")
    walk(player, true)
})

//-----------------SHINRA TENSEI------------------------//
const REPULSION = { damage: 5, edgeDamage: 2, radius: 14, ticks: 7, strength: 5, charge: 9, cooldown: 6 }
// Segurado: flutua, para no ar e devasta tudo em volta
const DEVASTATION = {
    height: 28, rise: 60, full: 160, wait: 20, chakra: 6, extra: 15, // ticks, chakra por segundo e a mais ao segurar
    radius: [25, 100], depth: [4, 11], damage: [4, 10], speed: 0.9, // [mínimo, carga cheia]
}
const lerp = (span, charge) => span[0] + (span[1] - span[0]) * charge

register({
    item: "rin_shinra", cost: 25, cooldown: 12, noSeals: true, // recarga de quando é segurado
    settings: {
        tap_cooldown_seconds: [REPULSION, "cooldown", { max: 3600 }], tap_damage: [REPULSION, "damage"], tap_edge_damage: [REPULSION, "edgeDamage"],
        tap_radius: [REPULSION, "radius", { min: 2, max: 40 }], tap_knockback: [REPULSION, "strength", { max: 30 }],
        held_extra_chakra_cost: [DEVASTATION, "extra"], held_chakra_cost_per_second: [DEVASTATION, "chakra"],
        held_min_charge_damage: [DEVASTATION.damage, 0], held_full_charge_damage: [DEVASTATION.damage, 1],
        held_min_charge_radius: [DEVASTATION.radius, 0, { min: 5, max: 100 }], held_full_charge_radius: [DEVASTATION.radius, 1, { min: 5, max: 100 }],
    },
    holdable: true,
    prepare: player => hasRinnegan(player) ? undefined : NO_RINNEGAN,
    *execute(player, _, charge) {
        const dim = player.dimension
        sound(dim, "mob.warden.sonic_charge", player.location, 1.5, 1.5)
        for (let t = 0; t < REPULSION.charge; t += 3) {
            effect(dim, "fox:rin_sugar", up(player.location, 1.1), 2.2)
            yield 3
        }
        if (heldLongEnough(player, charge, DEVASTATION.extra, REPULSION.cooldown)) yield* devastation(player, charge)
        else {
            player.playAnimation("animation.jutsu.repelir_rapido", { blendOutTime: 0.2 })
            yield* repulsion(player)
        }
    },
})

// Toque rápido: a onda de sempre, sem estragar o cenário
function* repulsion(player) {
    const dim = player.dimension, hitTargets = new Set()
    const center = up(player.location, 1), ground = groundAt(dim, center, 0.5, 5)
    sound(dim, "mob.warden.sonic_boom", center, 3, 0.7)
    sound(dim, "random.explode", center, 2.5, 0.6)
    shakeCamera(player, 1.6, 0.7)
    if (ground !== undefined) {
        effect(dim, "fox:rin_poeira", { ...center, y: ground + 0.2 }, REPULSION.radius)
        effect(dim, "fox:fx_pedras", { ...center, y: ground + 0.2 }, 3)
    }
    for (let t = 1; t <= REPULSION.ticks; t++) { // a onda cresce, e quem está longe é atingido depois
        const radius = REPULSION.radius * t / REPULSION.ticks
        if (ground !== undefined) dustEdge(dim, { ...center, y: ground }, radius, t)
        for (const target of targetsIn(player, dim, center, radius)) {
            if (hitTargets.has(target.id)) continue
            hitTargets.add(target.id)
            const { outward, near } = awayFrom(player, target, center, REPULSION.radius)
            hurt(player, target, REPULSION.edgeDamage + (REPULSION.damage - REPULSION.edgeDamage) * near)
            force(player, target, outward, REPULSION.strength * (0.5 + 0.5 * near), 0.6 + 0.4 * near)
        }
        reflectProjectiles(dim, center, radius, hitTargets)
        yield 1
    }
}

function awayFrom(player, target, center, radius) {
    const d = addVec(target.location, center, -1), farAway = Math.hypot(d.x, d.z)
    return { outward: farAway > 0.1 ? normalize({ ...d, y: 0 }) : frontOf(player), near: 1 - Math.min(1, farAway / radius) }
}

function reflectProjectiles(dim, center, radius, hitTargets) {
    for (const other of dim.getEntities({ location: center, maxDistance: radius })) {
        if (hitTargets.has(other.id) || !(other.typeId === "minecraft:item" || other.hasComponent("minecraft:projectile"))) continue
        hitTargets.add(other.id)
        boost(other, scaleUp(normalize(up(addVec(other.location, center, -1), 0.6)), 1.6))
    }
}

// Mantém o jogador em uma altura, corrigindo a queda a cada tick
function hover(player, height, maxValue = 0.9) {
    const missing = height - player.location.y
    shove(player, { x: 0, z: 0 }, 0, Math.max(-0.2, Math.min(maxValue, missing * 0.2)) + 0.08)
}

// Chunks longe do jogador não ficam carregados sozinhos: segura a área inteira enquanto a onda passa
const AREAS = ["fox_shinra_a", "fox_shinra_b", "fox_shinra_c"] // em faixas: cada uma aceita até 100 chunks
function loadArea(player, center, radius) {
    const { x, z } = center, dim = player.dimension
    const n = v => Math.round(v)
    releaseArea(dim)
    const span = radius * 2 / AREAS.length
    AREAS.forEach((area, i) => {
        const from = z - radius + span * i
        try { dim.runCommand(`tickingarea add ${n(x - radius)} 0 ${n(from)} ${n(x + radius)} 0 ${n(from + span)} ${area}`) } catch { }
    }) // sem elas, a onda só alcança o que já está carregado
}
function releaseArea(dim) {
    for (const area of AREAS) try { dim.runCommand(`tickingarea remove ${area}`) } catch { }
}
mc.system.run(() => { // sobra de um mundo fechado no meio do jutsu
    for (const id of ["overworld", "nether", "the_end"]) releaseArea(mc.world.getDimension(id))
})

function* devastation(player, pressed) {
    const dim = player.dimension, departure = { ...player.location }
    const ground = { ...departure, y: groundAt(dim, up(departure, 1), 0.5, 20) ?? departure.y }
    const ceiling = dim.getBlockFromRay(up(departure, 1.8), { x: 0, y: 1, z: 0 }, { maxDistance: DEVASTATION.height + 1, includePassableBlocks: false })
    const height = ceiling ? Math.max(departure.y, ceiling.block.location.y - 2.2) : departure.y + DEVASTATION.height
    loadArea(player, ground, DEVASTATION.radius[1])
    try {
        setPose(player, "flutuar")
        walk(player, false)
        sound(dim, "beacon.activate", departure, 3, 0.5)

        // flutua e carrega enquanto o botão estiver apertado; ao menos até chegar no alto
        let charge = 0
        for (let t = 0; ; t++) {
            const holdTicks = pressed.holding() && sustain(player, t, DEVASTATION.chakra)
            if (!holdTicks) pressed.letGo = true
            if (holdTicks) charge = Math.min(1, t / DEVASTATION.full)
            if (t >= DEVASTATION.rise && (!holdTicks || t >= DEVASTATION.full + DEVASTATION.wait)) break
            hover(player, height)
            const bodyPos = up(player.location, 1)
            if (t % 3 === 0) effect(dim, "fox:rin_sugar", bodyPos, 2)
            if (t % 10 === 0) effect(dim, "fox:rin_rochas", up(ground, 0.3), height - ground.y)
            if (t % 20 === 0) sound(dim, "respawn_anchor.charge", bodyPos, 3, 0.5 + charge * 0.7)
            chargeMeter(player, "Shinra Tensei", charge)
            yield 1
        }

        const radius = lerp(DEVASTATION.radius, charge), damage = lerp(DEVASTATION.damage, charge)
        player.onScreenDisplay.setActionBar("§5§lSHINRA TENSEI")
        setPose(player, "estourar")
        sound(dim, "mob.warden.sonic_boom", player.location, 6, 0.5)
        sound(dim, "random.explode", player.location, 6, 0.5)

        const hitTargets = new Set()
        let t = 0
        for (const reach of devastate(dim, ground, radius, lerp(DEVASTATION.depth, charge), DEVASTATION.speed)) {
            hover(player, height)
            waveFront(dim, ground, reach, t)
            if (t % 8 === 0) {
                sound(dim, "random.explode", player.location, 4, 0.4 + Math.random() * 0.3)
                command(player, `camerashake add @a[r=${Math.round(radius + 20)}] ${(1.2 + charge).toFixed(1)} 0.6 positional`)
            }
            for (const target of dim.getEntities({ location: ground, maxDistance: reach + 1 })) {
                // a frente da onda fere uma vez; quem ficou para dentro continua sendo castigado
                const fresh = !hitTargets.has(target.id)
                if (!canHurt(target, player) || (!fresh && t % 20 !== 0)) continue
                hitTargets.add(target.id)
                const { outward, near } = awayFrom(player, target, ground, radius)
                hurt(player, target, (fresh ? damage : damage * 0.1) * (0.5 + 0.5 * near))
                force(player, target, outward, 5, 0.9)
            }
            reflectProjectiles(dim, ground, Math.min(30, reach), hitTargets)
            t++
            yield 1
        }
        for (let ended = 0; ended < 15; ended++) {
            hover(player, height)
            yield 1
        }
    } finally {
        setPose(player, "none")
        releaseArea(dim)
        if (player.isValid()) {
            walk(player, true)
            softLanding(player) // ele está acima de uma cratera
        }
    }
}

// Poeira na borda de uma onda que cresce
function dustEdge(dim, ground, radius, t) {
    for (let i = 0; i < 6; i++) {
        const a = t * 0.7 + i / 6 * Math.PI * 2
        effect(dim, "fox:rin_muralha", up(addVec(ground, { x: Math.cos(a), y: 0, z: Math.sin(a) }, radius), 0.8), 1.6)
    }
}

// Poeira e pedaços de chão voando na borda da onda
export function waveFront(dim, ground, radius, t, debris = true) {
    const points = Math.min(12, 4 + radius / 8), yaw = t * 0.7
    for (let i = 0; i < points; i++) {
        const a = yaw + i / points * Math.PI * 2, outward = { x: Math.cos(a), y: 0, z: Math.sin(a) }
        const pos = up(addVec(ground, outward, radius), 1)
        effect(dim, "fox:rin_muralha", pos, 2 + radius / 25)
        if (debris && i === 0 && t % 4 === 0) throwDebris(dim, up(pos, 2), { x: outward.x * 0.9, y: 0.8, z: outward.z * 0.9 }, t % 8 ? 1 : 2)
    }
}

//-----------------CHIBAKU TENSEI------------------------//
// O orbe se forma, sobe e suga enquanto o botão estiver apertado. Cada pedaço de chão que chega aumenta a massa.
// Ele nunca para de crescer: só o chakra de quem usa (ou soltar o botão) o faz cair.
const CORE = {
    reach: 40, height: 40, rise: 36, minValue: 30, chakra: 5, extra: 20, // ticks, chakra por segundo e a mais ao segurar
    mass: 59, flight: 40, every: 2, chunk: 2, // pedaços até o tamanho 1 (a barra cheia), ticks de voo, intervalo entre um e outro, e raio em blocos de cada um
    suctionRadius: [12, 36], digRadius: [5, 27], trapRadius: [2, 9.5], trappedDamage: 0.6, // [começo, tamanho 1]; acima de 1 continua na mesma conta
    finalDamage: [4, 12], explosion: [16, 60], crater: [6, 18], craterRadius: [6.4, 24],
    radius: [3.6, 10.9], climb: 16, // raio do orbe (o do modelo), e quantos blocos ele sobe por tamanho
    loaded: 115, // o maior raio que loadArea aceita
}
// Até 1 cresce igual à massa; daí em diante mais devagar, mas sem fim: 4 vezes a massa dá o dobro do tamanho
const sizeOf = mass => mass <= CORE.mass ? mass / CORE.mass : Math.sqrt(mass / CORE.mass)

// O orbe dura o quanto o chakra durar, então não tem prazo para sumir: o que sobrou de um mundo fechado no meio some ao carregar
const orbs = new Set()
function spawnOrb(dim, pos) {
    const orbEntity = dim.spawnEntity("fox:chibaku", pos)
    orbs.add(orbEntity.id)
    return orbEntity
}
function removeOrb(orbEntity) {
    orbs.delete(orbEntity.id)
    if (orbEntity.isValid()) orbEntity.remove()
}
mc.world.afterEvents.entityLoad.subscribe(({ entity }) => {
    if (entity.isValid() && entity.typeId === "fox:chibaku" && !orbs.has(entity.id)) entity.remove()
})

// Toque rápido: um orbe pequeno e baixo, que junta, cai e estoura em uns 2 segundos
const QUICK_CORE = { height: 12, radius: 13, gather: 30, chunks: 14, flight: 15, damage: 5, explosion: 12, caught: 6, cooldown: 12 }

function* quickCore(player, ground) {
    const dim = player.dimension, high = up(ground, QUICK_CORE.height), flying = new Set()
    const orbEntity = spawnOrb(dim, high)
    let mass = 0
    try {
        sound(dim, "beacon.activate", high, 2, 1)
        for (let t = 0; t < QUICK_CORE.gather; t++) {
            if (t < QUICK_CORE.chunks) {
                const a = t / QUICK_CORE.chunks * Math.PI * 2, r = randomBetween(2, 7)
                const chunk = digUpBlock(dim, { x: ground.x + Math.cos(a) * r, y: ground.y, z: ground.z + Math.sin(a) * r }, 3, 8, false)
                if (chunk) {
                    flying.add({ ...chunk, t: 0, side: randomBetween(-3, 3) })
                    if (flying.size === 1) orbEntity.setProperty("fox:bloco", chunk.material)
                }
            }
            for (const chunk of flying) {
                const f = ++chunk.t / QUICK_CORE.flight
                if (f < 1 && chunk.blockEntity.isValid()) {
                    chunk.blockEntity.teleport(flyTo(chunk.pos, high, f, chunk.side))
                    continue
                }
                flying.delete(chunk)
                if (chunk.blockEntity.isValid()) chunk.blockEntity.remove()
                orbEntity.setProperty("fox:massa", ++mass)
            }
            if (t % 2 === 0) for (const target of targetsIn(player, dim, high, QUICK_CORE.radius)) drag(player, target, up(high, -2.5), 1.6, 0.12)
            yield 1
        }
        // a rocha cai mais rápido que eles: quem está preso nela desce junto
        const trapped = targetsIn(player, dim, high, QUICK_CORE.caught)
        for (const target of trapped) if (!launch(target, { x: 0, z: 0 }, 0, -1.8)) target.applyKnockback(0, 0, 0, -1.8)
        for (let y = high.y, fall = 0.6; y > ground.y + 1; fall += 0.3) {
            y = Math.max(ground.y + 1, y - fall)
            orbEntity.teleport({ ...high, y })
            yield 1
        }
        const impact = up(ground, 1)
        sound(dim, "random.explode", impact, 3, 0.8)
        shakeCamera(player, 0.9, 0.5)
        effect(dim, "fox:rin_poeira", up(ground, 0.2), QUICK_CORE.explosion)
        effect(dim, "fox:rin_anel", up(ground, 0.2), QUICK_CORE.explosion)
        const wounded = new Map([...trapped, ...targetsIn(player, dim, impact, QUICK_CORE.explosion)].filter(target => target.isValid()).map(target => [target.id, target]))
        for (const target of wounded.values()) {
            hurt(player, target, QUICK_CORE.damage)
            shove(target, awayFrom(player, target, ground, QUICK_CORE.explosion).outward, 1.4, 0.5)
        }
        dustBlast(dim, ground, QUICK_CORE.explosion)
    } finally {
        for (const { blockEntity } of flying) if (blockEntity.isValid()) blockEntity.remove()
        removeOrb(orbEntity)
    }
}

register({
    item: "rin_chibaku", cost: 30, cooldown: 40, noSeals: true, // recarga de quando é segurado
    settings: {
        range: [CORE, "reach", { min: 5, max: 60 }],
        tap_cooldown_seconds: [QUICK_CORE, "cooldown", { max: 3600 }], tap_damage: [QUICK_CORE, "damage"], tap_explosion_radius: [QUICK_CORE, "explosion", { min: 2, max: 60 }],
        held_extra_chakra_cost: [CORE, "extra"], held_chakra_cost_per_second: [CORE, "chakra"], held_trapped_damage_per_second: [CORE, "trappedDamage"],
        held_min_charge_damage: [CORE.finalDamage, 0], held_full_charge_damage: [CORE.finalDamage, 1],
        held_min_charge_radius: [CORE.explosion, 0, { min: 3, max: 120 }], held_full_charge_radius: [CORE.explosion, 1, { min: 3, max: 120 }],
        held_min_charge_crater_radius: [CORE.craterRadius, 0, { max: 60 }], held_full_charge_crater_radius: [CORE.craterRadius, 1, { max: 60 }],
    },
    gesture: "nucleo", holdable: true,
    prepare(player) {
        if (!hasRinnegan(player)) return NO_RINNEGAN
        const dim = player.dimension, aim = aimPoint(player, CORE.reach), y = groundAt(dim, aim, 1.5, 30)
        if (y === undefined) return fail("aim_ground")
        const ground = { ...aim, y }
        const ceiling = dim.getBlockFromRay(up(ground, 1), { x: 0, y: 1, z: 0 }, { maxDistance: 250, includePassableBlocks: false })
        const height = ceiling ? Math.min(CORE.height, ceiling.block.location.y - y - 11) : CORE.height
        if (height < 8) return fail("no_room_orb")
        blockRecharge(player, 2) // até o primeiro passo do jutsu, no tick seguinte
        return { ground, high: up(ground, height), roof: ceiling?.block.location.y ?? Infinity }
    },
    *execute(player, { ground, high, roof }, pressed) {
        const dim = player.dimension, core = { ...high } // o meio do orbe: sobe conforme ele cresce
        const trapped = new Map() // alvo -> direção dentro da esfera
        const flying = new Set() // pedaços a caminho
        // agachado o chakra volta depressa demais, e o orbe não cairia nunca: nada de recarregar até o jutsu acabar
        const noRecharge = (ticks = 2) => blockRecharge(player, ticks)
        noRecharge(10)
        yield 8
        if (!heldLongEnough(player, pressed, CORE.extra, QUICK_CORE.cooldown)) return yield* quickCore(player, ground)
        const start = addVec(up(player.location, 1.5), frontOf(player), 1)
        const orbEntity = spawnOrb(dim, start)
        let mass = 0, loaded = false, material = 1, opened = false // opened: a cratera terminou
        try {
            setPose(player, "orbe")
            sound(dim, "beacon.activate", start, 2, 0.5)
            for (let t = 1; t <= CORE.rise; t++) {
                noRecharge()
                orbEntity.teleport(addVec(start, addVec(high, start, -1), 1 - (1 - t / CORE.rise) ** 2))
                yield 1
            }
            sound(dim, "mob.wither.spawn", high, 2.5, 0.5)

            for (let t = 0; ; t++) {
                const holdTicks = pressed.holding() && sustain(player, t, CORE.chakra)
                noRecharge()
                if (!holdTicks) pressed.letGo = true
                const digging = holdTicks || t < CORE.minValue
                if (!digging && !flying.size) break
                const charge = sizeOf(mass)
                if (digging && t % CORE.every === 0) digUp(charge)
                pullChunks()
                sugar(charge, t)
                if (t % 5 === 0) effect(dim, "fox:rin_rochas", up(ground, 0.3), core.y - ground.y)
                if (t % 12 === 0) effect(dim, "fox:rin_poeira", up(ground, 0.2), 6)
                if (t % 20 === 0) {
                    sound(dim, "mob.irongolem.crack", core, 3, 0.5 + Math.min(1, charge) * 0.3)
                    shakeCamera(player, Math.min(2, 0.3 + charge * 0.5), 1.1)
                }
                chargeMeter(player, "Chibaku Tensei", charge)
                yield 1
            }
            const charge = sizeOf(mass), craterRadius = lerp(CORE.craterRadius, charge)
            setPose(player, "none")
            loaded = true // a cratera pode passar do que está carregado em volta do jogador
            loadArea(player, ground, Math.min(CORE.loaded, craterRadius))
            const { x, z } = player.location
            if (Math.hypot(x - ground.x, z - ground.z) < craterRadius + 4) softLanding(player, () => opened) // o chão dele vai sumir

            // a esfera despenca com todo mundo dentro
            sound(dim, "mob.enderdragon.growl", core, 3, 0.5)
            const orbRadius = lerp(CORE.radius, charge)
            let fall = 0.25
            for (; core.y > ground.y + orbRadius; fall += 0.16) {
                noRecharge()
                core.y = Math.max(ground.y + orbRadius, core.y - fall)
                orbEntity.teleport(core)
                holdTrapped(core, ground.y + 0.5)
                yield 1
            }
            impact(charge)
            // o chão se abre debaixo dela, e ela afunda na cratera até se desfazer no fundo
            const depth = lerp(CORE.crater, charge), bottom = ground.y - depth + orbRadius * 0.8
            const sink = (core.y - bottom) / (craterRadius / 2) // chega ao fundo junto com a borda da cratera
            for (const _ of devastate(dim, ground, craterRadius, depth, 2)) {
                noRecharge()
                core.y = Math.max(bottom, core.y - Math.max(sink, fall *= 0.85))
                orbEntity.teleport(core)
                yield 1
            }
            shatter(orbRadius)
        } finally {
            setPose(player, "none")
            for (const { blockEntity } of flying) if (blockEntity.isValid()) blockEntity.remove()
            removeOrb(orbEntity)
            if (loaded) releaseArea(dim)
            opened = true
        }

        // Sem chão para arrancar (já foi todo, ou ainda não carregou) o orbe cresce do mesmo jeito
        function digUp(charge) {
            for (let tries = 0; tries < 3; tries++) if (digAt(lerp(CORE.digRadius, charge))) return
            grow()
        }

        function digAt(reach) {
            const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * reach
            const point = { x: ground.x + Math.cos(a) * r, y: ground.y, z: ground.z + Math.sin(a) * r }, { x, z } = player.location
            if (Math.hypot(point.x - x, point.z - z) < CORE.chunk + 2) return false // não abre o chão debaixo de quem usa
            try {
                const chunk = digUpBlock(dim, point, Math.min(8, high.y - ground.y - 6), 20, true, CORE.chunk)
                if (!chunk) return false
                flying.add({ ...chunk, t: 0, side: randomBetween(-6, 6) })
                if (mass === 0 && flying.size === 1) orbEntity.setProperty("fox:bloco", material = chunk.material)
                effect(dim, "fox:te_poeira", up(chunk.pos, 1), 1.2)
                sound(dim, "dig.stone", chunk.pos, 2, 0.5)
                return true
            } catch { return false } // chunk não carregado
        }

        function grow() {
            const size = sizeOf(++mass)
            orbEntity.setProperty("fox:massa", Math.round(size * 60)) // o modelo tem 60 rochas; depois delas, só aumenta
            // com teto em cima, sobe só até encostar nele
            core.y = Math.max(core.y, Math.min(high.y + size * CORE.climb, roof - lerp(CORE.radius, size) - 1))
            orbEntity.teleport(core)
        }

        function pullChunks() {
            for (const chunk of flying) {
                const f = ++chunk.t / CORE.flight
                if (f < 1 && chunk.blockEntity.isValid()) {
                    chunk.blockEntity.teleport(flyTo(chunk.pos, core, f, chunk.side))
                    continue
                }
                flying.delete(chunk)
                if (chunk.blockEntity.isValid()) chunk.blockEntity.remove()
                grow()
                if (mass % 3 === 0) sound(dim, "mob.irongolem.crack", core, 2, 0.8)
            }
        }

        function sugar(charge, t) {
            const trapRadius = lerp(CORE.trapRadius, charge)
            if (t % 2 === 0) for (const target of targetsIn(player, dim, core, lerp(CORE.suctionRadius, charge) + (core.y - ground.y) * 0.8)) {
                if (trapped.has(target)) continue
                if (distanceBetween(chestOf(target), core) > trapRadius + 1) { drag(player, target, up(core, -middleOf(target)), 2.2, 0.09); continue }
                if (bodyOf(target).id !== target.id || !overpower(player, target)) continue // sem chakra para um inimigo forte
                trapped.set(target, normalize(addVec(chestOf(target), core, -1)))
            }
            holdTrapped(core)
            if (t % 20 === 10) for (const target of trapped.keys()) hurt(player, target, CORE.trappedDamage)
        }

        function holdTrapped(center, minValue = -Infinity) {
            for (const [target, dir] of trapped) {
                if (!canHurt(target, player)) { trapped.delete(target); continue }
                const spot = addVec(center, dir, 1.2)
                try { carry(target, { ...spot, y: Math.max(minValue, spot.y - middleOf(target)) }) } catch { trapped.delete(target) }
            }
        }

        function impact(charge) {
            const radius = lerp(CORE.explosion, charge), center = up(ground, 1)
            sound(dim, "random.explode", center, 6, 0.5)
            sound(dim, "mob.irongolem.crack", center, 4, 0.4)
            shakeCamera(player, Math.min(4, 2 + charge * 1.5), 1.4) // 4 é o máximo do jogo
            effect(dim, "fox:rin_anel", up(ground, 0.2), radius * 1.3)
            effect(dim, "fox:rin_poeira", up(ground, 0.3), radius * 1.4)
            for (const target of targetsIn(player, dim, center, radius)) {
                hurt(player, target, lerp(CORE.finalDamage, charge))
                shove(target, awayFrom(player, target, ground, radius).outward, 2.2 + Math.min(1.5, charge) * 2, 0.9)
            }
            dustBlast(dim, ground, radius)
        }

        // No fundo da cratera a pedra se parte, e os pedaços voam para fora
        function shatter(orbRadius) {
            removeOrb(orbEntity)
            sound(dim, "random.explode", core, 4, 0.7)
            sound(dim, "mob.irongolem.crack", core, 4, 0.6)
            effect(dim, "fox:rin_poeira", core, orbRadius * 1.5)
            for (let i = 0; i < 12; i++) {
                const a = i / 12 * Math.PI * 2, outward = { x: Math.cos(a), y: 0, z: Math.sin(a) }
                throwDebris(dim, up(addVec(core, outward, orbRadius * 0.5), orbRadius * 0.5), { x: outward.x * 0.9, y: randomBetween(0.8, 1.3), z: outward.z * 0.9 }, material)
            }
        }
    },
})

//-----------------CAMINHO PRETA: ABSORÇÃO------------------------//
// Enquanto dura, todo jutsu que chega perto é anulado e o chakra que ele custou vem para quem usou (ninja/absorb.js).
// free: chakra dos que não têm custo, como o rasengan, a bijuudama e os do Shukaku
const PRETA = { ticks: 60, radius: 4, percent: 100, free: 40 }
const CHAKRA_COLORS = {
    fogo: { red: 1, green: 0.45, blue: 0.12 }, vento: { red: 0.75, green: 1, blue: 0.85 }, terra: { red: 0.8, green: 0.55, blue: 0.3 },
    agua: { red: 0.25, green: 0.6, blue: 1 }, raio: { red: 0.55, green: 0.85, blue: 1 }, madeira: { red: 0.45, green: 0.85, blue: 0.35 },
    rinnegan: { red: 0.7, green: 0.4, blue: 1 },
}
const CHAKRA_BLUE = { red: 0.4, green: 0.75, blue: 1 }
const WILD_CHAKRA = { red: 1, green: 0.25, blue: 0.3 } // bijuus

register({
    item: "rin_preta",
    settings: {
        duration_seconds: [PRETA, "ticks", { min: 0.5, max: 60, x: 20 }], radius: [PRETA, "radius", { min: 1, max: 20 }],
        chakra_absorbed_percent: [PRETA, "percent", { max: 1000 }], chakra_from_jutsus_without_cost: [PRETA, "free"],
    },
    cost: 20, cooldown: 15, noSeals: true,
    prepare: player => hasRinnegan(player) ? {} : { error: text("needs_rinnegan") },
    *execute(player) {
        const { dimension: dim } = player, chest = () => up(player.location, 1.1)
        startAbsorbing(player, PRETA.radius, (id, spent, pos) => {
            const jutsu = jutsuInfo(id), chakra = Math.round((spent || PRETA.free) * PRETA.percent / 100), to = chest(), way = addVec(pos, to, -1)
            const wild = id === "bijudama_item" || id === "shukaku" || id === "kurama" || jutsu?.forms
            const color = wild ? WILD_CHAKRA : CHAKRA_COLORS[jutsu?.element] ?? CHAKRA_BLUE
            player.setProperty("fox:chakra", Math.min(player.getProperty("fox:chakra_max"), player.getProperty("fox:chakra") + chakra))
            effect(dim, "fox:pr_sugado", to, Math.max(1.5, Math.min(12, Math.hypot(way.x, way.y, way.z))), normalize(way), color)
            effect(dim, "fox:pr_clarao", to, 1, undefined, color)
            sound(dim, "respawn_anchor.charge", to, 1.5, 1.5)
            sound(dim, "random.orb", to, 0.8, 0.6)
            player.onScreenDisplay.setActionBar(msg("§d", text("preta.absorbed", jutsu?.name ?? (id === "rasengan" ? "Rasengan" : "Chakra"), `+${chakra}`)))
        })
        try {
            effect(dim, "fox:rin_onda", chest(), 1.4)
            sound(dim, "respawn_anchor.charge", player.location, 1.5, 0.8)
            for (let t = 0; t < PRETA.ticks; t++) {
                if (t % 60 === 0) player.playAnimation("animation.jutsu.absorver", { blendOutTime: 0.2 })
                effect(dim, "fox:pr_espiral", chest(), 2, undefined, CHAKRA_BLUE)
                if (t % 2 === 0) effect(dim, "fox:pr_barreira", chest(), 2, undefined, CHAKRA_BLUE)
                if (t % 20 === 10) sound(dim, "mob.elderguardian.curse", player.location, 0.25, 1.8)
                yield 1
            }
        } finally {
            stopAbsorbing(player)
        }
    },
})
