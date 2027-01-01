import * as mc from "@minecraft/server"
import { explodeBijuudama } from "../jutsus/explosion.js"
import { absorb, absorberNear, absorbHit } from "../ninja/absorb.js"
import { tryDodge } from "../ninja/dodge.js"
import { asReturned, attackerOf, currentReturn, fanOnPath, returnedPower, sendBack, turnBack } from "../ninja/gunbai.js"
import { awayFromWave, waveAt } from "../ninja/repel.js"
import { blockHit } from "../ninja/shield.js"
import { widthOf } from "../ninja/strength.js"
import { msg } from "../ninja/text.js"

// O que as lutas contra as bijuus (shukaku.js e kurama.js) têm em comum: efeitos, golpes e projéteis do chefe.
const FIGHT_RANGE = 64
const ownFamily = boss => boss.typeId.slice(4) // a família de cada uma tem o nome dela: não fere as da mesma

export const addVec = (a, b, scale = 1) => ({ x: a.x + b.x * scale, y: a.y + b.y * scale, z: a.z + b.z * scale })
export const flatDist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
export const pickRandom = (min, max) => min + Math.random() * (max - min)

export function direction(from, toward) {
    const d = { x: toward.x - from.x, y: toward.y - from.y, z: toward.z - from.z }
    const scaleSize = Math.hypot(d.x, d.y, d.z) || 1
    return { x: d.x / scaleSize, y: d.y / scaleSize, z: d.z / scaleSize }
}
export const flatDirection = (from, toward) => direction({ ...from, y: 0 }, { ...toward, y: 0 })

export function effect(dim, name, pos, variables = {}) {
    const vars = new mc.MolangVariableMap()
    for (const key in variables) vars.setFloat("variable." + key, variables[key])
    // falha em chunk não carregado; é só visual
    try { dim.spawnParticle(name, pos, vars) } catch { }
}

export function sound(dim, name, pos, volume = 3, pitch = 1) {
    try { dim.playSound(name, pos, { volume, pitch }) } catch { }
}

export function shakeCamera(boss, strength, seconds) {
    try { boss.runCommand(`camerashake add @a[r=45] ${strength} ${seconds} positional`) } catch { }
}

export function notify(boss, ...text) {
    for (const p of boss.dimension.getPlayers({ location: boss.location, maxDistance: FIGHT_RANGE })) {
        p.onScreenDisplay.setActionBar(msg("§l", ...text)) // o título é usado pelo painel (ninja/hud.js)
    }
}

const distanceBetween = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
// O chefe é largo: um jutsu dele que voltou o alcança pela beira do corpo, e não só pelo centro
const reachOf = (boss, target, pos) => distanceBetween(target.location, pos) - (target.id === boss.id ? widthOf(boss) / 2 : 0)

export function victims(boss, pos, radius) {
    const back = currentReturn()
    if (back?.owner === boss.id) return boss.dimension // devolvido pela Gunbai: pega qualquer um, menos quem o devolveu
        .getEntities({ location: pos, maxDistance: radius + widthOf(boss) / 2, excludeFamilies: ["jutsu"] })
        .filter(e => e.hasComponent("minecraft:health") && e.id !== back.by.id && reachOf(boss, e, pos) <= radius)
    return boss.dimension
        .getEntities({ location: pos, maxDistance: radius, excludeFamilies: [ownFamily(boss), "jutsu"] })
        .filter(e => e.hasComponent("minecraft:health"))
}

// physical: golpe do corpo dele (garra, cauda, investida), que não é jutsu e o Caminho Preta não segura
export function hurt(boss, target, damage, dir, knockback, height, physical = false) {
    const attacker = attackerOf(boss)
    if (!physical && absorbHit(target, ownFamily(boss), attacker)) return
    const back = !physical && sendBack(target, ownFamily(boss), attacker), power = Math.round(returnedPower(damage, back))
    if (back) { // com a Gunbai erguida, o dano volta para o chefe
        try { attacker.applyDamage(power, { cause: mc.EntityDamageCause.entityAttack, damagingEntity: target }) } catch { }
        return
    }
    if (blockHit(target, power, attacker)) return // no domo do Mokuton ou no escudo de areia
    try {
        target.applyDamage(power, { cause: mc.EntityDamageCause.entityAttack, damagingEntity: attacker })
        if (target.id !== boss.id) target.applyKnockback(dir.x, dir.z, knockback, height)
    } catch { } // o alvo pode ter morrido ou não aceitar empurrão
}

// Repete fn(t) a cada tick até ela devolver true ou o tempo acabar
export function repeatEvery(ticks, fn) {
    let t = 0
    const id = mc.system.runInterval(() => {
        let finished = true
        try { finished = fn(t) === true || ++t >= ticks } catch { }
        if (finished) mc.system.clearRun(id)
    })
}

export function groundBelow(dim, pos) {
    const target = dim.getBlockFromRay(addVec(pos, { x: 0, y: 1, z: 0 }), { x: 0, y: -1, z: 0 }, { maxDistance: 24 })
    return { x: pos.x, y: target ? target.block.location.y + 1 : pos.y, z: pos.z }
}

export function explosion(boss, pos, radius, damage) {
    const dim = boss.dimension
    effect(dim, "fox:sk_areia", pos, { tam: radius / 3 })
    effect(dim, "fox:sk_nuvem", pos, { tam: radius / 2 })
    sound(dim, "random.explode", pos, 3, 0.8)
    for (const target of victims(boss, pos, radius)) {
        hurt(boss, target, damage, flatDirection(pos, target.location), 1.5, 0.5)
    }
}

// Projétil controlado por script: anda até bater em algo ou o tempo acabar. onHit(pos, hits): hits é quem ele tocou
export function projectileJutsu(boss, origin, dir, { speed, radius, onFly, onHit, onAbsorb }) {
    const dim = boss.dimension
    let pos = origin, turned, back, end = 69 // back: voltou com a Gunbai. end: tick em que ele acaba
    dir = { ...dir }
    const shot = {}, dodged = new Set() // dodged: quem desviou com o sharingan
    repeatEvery(Infinity, t => asReturned(back, () => {
        // passos curtos para não atravessar paredes nem jogadores
        for (let i = 0; i < 2; i++) {
            const shooter = back?.by ?? boss, guard = fanOnPath(dim, pos, dir, speed / 2, shooter, radius, ownFamily(boss))
            if (guard) {
                back = turnBack(guard, boss, shooter, pos, dir)
                dodged.clear()
                end = t + 70
                return // o resto do voo já é dele
            }
            pos = addVec(pos, dir, speed / 2)
            const absorber = absorberNear(dim, pos, shooter.id, radius)
            if (absorber) { // Caminho Preta: some sem explodir
                onAbsorb?.()
                absorb(absorber, shot, ownFamily(boss), undefined, pos, shooter)
                return true
            }
            const wave = waveAt(dim, pos, boss.id, radius)
            if (wave && wave !== turned) { // a onda de areia de um jogador joga o tiro para longe
                turned = wave
                dir = awayFromWave(wave, pos)
                sound(dim, "dig.sand", pos, 3, 0.5)
            }
            const blockEntity = dim.getBlock(pos)
            if (!blockEntity) return true
            const hits = victims(boss, pos, radius).filter(target => !dodged.has(target.id) && (!tryDodge(target, dir) || !dodged.add(target.id)))
            if ((!blockEntity.isAir && !blockEntity.isLiquid) || hits.length > 0) {
                onHit(pos, hits)
                return true
            }
        }
        onFly(pos, t)
        if (t < end) return
        onHit(pos, [])
        return true
    }))
}

/** even: o mesmo dano na explosão inteira. spared: quem ela não fere */
export function bijuudamaExplosion(boss, pos, radius, damage, { even = false, spared = [] } = {}) {
    const dim = boss.dimension
    const big = radius > 9
    explodeBijuudama(dim, pos, radius)
    // dano cheio no centro, um terço na borda
    for (const target of victims(boss, pos, radius)) {
        if (spared.some(({ id }) => id === target.id)) continue
        const near = 1 - reachOf(boss, target, pos) / radius
        hurt(boss, target, even ? damage : Math.round(damage * (0.33 + 0.67 * Math.max(0, near))), flatDirection(pos, target.location), big ? 5 : 2.5, big ? 1 : 0.6)
    }
}
