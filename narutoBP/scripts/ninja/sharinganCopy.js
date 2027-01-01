import * as mc from "@minecraft/server"
import { JUTSUS } from "./config.js"
import { copiedJutsu, copyOf, forgetCopy, keepCopy, playersWithCopy } from "./copied.js"
import { holdingJutsus, updateJutsus } from "./hotbar.js"
import { onJutsu } from "./jutsuEvents.js"
import { available } from "./jutsuChoice.js"
import { tune } from "./loadBalance.js"
import { mangekyouOf, tomoeOf } from "./playerData.js"
import { msg, t } from "./text.js"

// Sharingan de 2 tomoes ou mais: quem vê alguém usar um jutsu o copia e pode usá-lo uma vez, pagando o chakra dele.
// Fica só o último visto. Linhagens (madeira, areia), rinnegan e mangekyou não dá para copiar, como na obra.
const COPY = { range: 32, seconds: 120 }
tune(["doujutsu"], {
    copy_range: [COPY, "range", { max: 64 }],
    copied_jutsu_lasts_seconds: [COPY, "seconds", { min: 1, max: 3600 }],
})
const COPYABLE = new Set(["fogo", "vento", "terra", "agua", "raio"])
const canCopy = player => tomoeOf(player) >= 2 || !!mangekyouOf(player)

// Na frente do jogador, perto, e sem parede no meio
function sees(player, caster) {
    if (player.dimension.id !== caster.dimension.id) return false
    const eyes = player.getHeadLocation(), to = caster.getHeadLocation(), d = { x: to.x - eyes.x, y: to.y - eyes.y, z: to.z - eyes.z }
    const far = Math.hypot(d.x, d.y, d.z)
    if (far > COPY.range) return false
    if (far < 0.5) return true
    const dir = { x: d.x / far, y: d.y / far, z: d.z / far }, aim = player.getViewDirection()
    if (aim.x * dir.x + aim.y * dir.y + aim.z * dir.z < 0.5) return false // 60 graus para cada lado
    return !player.dimension.getBlockFromRay(eyes, dir, { maxDistance: far, includePassableBlocks: false })
}

function copy(player, jutsu) {
    if (copyOf(player)?.used) return // está usando a cópia anterior agora
    const same = copyOf(player)?.id === jutsu.id
    keepCopy(player, jutsu.id, COPY.seconds * 20)
    if (same) return // só renova o tempo
    player.onScreenDisplay.setActionBar(msg("§c", t(holdingJutsus(player) ? "sharingan.copied" : "sharingan.copied_hint", jutsu.name)))
    player.playAnimation("animation.sharingan.copiar", { blendOutTime: 0.1 })
    player.playSound("respawn_anchor.charge", { pitch: 1.7, volume: 0.7 })
    updateJutsus(player)
}

function drop(player) {
    forgetCopy(player)
    updateJutsus(player)
}

onJutsu((caster, item, phase, held) => {
    const own = copyOf(caster)
    if (own?.id === item) {
        // os de segurar e os que dependem do item na mão só o perdem quando acabam
        if (phase === "start" && held) own.used = true
        else mc.system.run(() => { if (caster.isValid() && copyOf(caster) === own) drop(caster) })
    }
    const jutsu = phase === "start" && JUTSUS.find(({ id }) => id === item)
    if (!jutsu || !COPYABLE.has(jutsu.element)) return
    for (const player of mc.world.getAllPlayers()) {
        if (player.id !== caster.id && canCopy(player) && !available(player, jutsu) && sees(player, caster)) copy(player, jutsu)
    }
})

// A cópia some com o tempo, ao desligar o sharingan ou se o jogador ganhou o próprio elemento dela
mc.system.runInterval(() => {
    for (const player of playersWithCopy()) {
        const { used, until } = copyOf(player), jutsu = copiedJutsu(player)
        if (used || (mc.system.currentTick < until && canCopy(player) && jutsu && !available(player, jutsu))) continue
        drop(player)
    }
}, 20)
