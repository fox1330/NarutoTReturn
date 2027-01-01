import * as mc from "@minecraft/server"
import { BIJUUDAMA, castSpeed, trackBijuudama, chargeBijuudama } from "./jutsus/bijuudama.js"
import { absorbHit } from "./ninja/absorb.js"
import { RASENGAN, clash } from "./jutsus/clash.js"
import { burstRasengan, formRasengan } from "./jutsus/kcCloak.js"
import { startCooldown } from "./jutsus/elements/base.js"
import { dealDamage } from "./ninja/combat.js"
import { BEAST_CLOAKS, JUTSU_BOOST } from "./ninja/config.js"
import { asReturned, sendBack } from "./ninja/gunbai.js"
import { lockMovement } from "./ninja/inputLock.js"
import { isRising } from "./ninja/rising.js"
import { isSealing } from "./ninja/seals.js"
import { msg, t } from "./ninja/text.js"

const rasengans = new Map() // id do jogador -> espera que apaga o rasengan dele
const charging = new Map() // id do jogador -> tick em que pode usar a bijudama de novo

//variaveis 




//debug das propriedades
const debug = false
if (debug == true) {

    mc.system.runInterval(() => {
        for (const player of mc.world.getAllPlayers()) {
            const prop = player.getProperty('fox:attacks')
            console.warn(prop)
        }
    })

}


mc.world.beforeEvents.worldInitialize.subscribe(
    ev => {
        //bijdudama
        ev.itemComponentRegistry.registerCustomComponent(
            'fox:bijudama_custom', {
            onUse: ({ source: player }) => {
                if (!BEAST_CLOAKS.includes(player.getProperty('fox:modes'))) {
                    player.onScreenDisplay.setActionBar(msg("§c", t("error.needs_form", t("form.kc_cloak4"))))
                    return
                }
                // o jogo já iniciou a recarga do item antes de chegar aqui, então getItemCooldown não serve para conferir
                const now = mc.system.currentTick
                if (now < (charging.get(player.id) ?? 0)) return
                if (isRising(player)) return
                const { cast, cooldown } = BIJUUDAMA, end = cast + 6 // um instante parado depois do disparo
                charging.set(player.id, now + Math.max(cooldown * 20 - 5, end + 2))
                startCooldown(player, "bijudama", BIJUUDAMA.cooldown, BIJUUDAMA.cooldown !== 10)
                lockMovement(player, end)
                player.setProperty("fox:cast_speed", castSpeed())
                player.setProperty("fox:attacks", "bijudama")
                chargeBijuudama(player)
                const launchSpeed = 2
                mc.system.runTimeout(() => {
                    // morreu, saiu ou se destransformou enquanto carregava
                    if (!player.isValid() || !BEAST_CLOAKS.includes(player.getProperty('fox:modes')) || player.getComponent("minecraft:health").currentValue <= 0) return
                    // nasce à frente, para não bater em quem lançou, a não ser que haja uma parede colada
                    const dir = player.getViewDirection(), { x, y, z } = player.getHeadLocation()
                    const wall = player.dimension.getBlockFromRay({ x, y, z }, dir, { maxDistance: 3.5, includePassableBlocks: false })
                    const farAway = wall ? 0.3 : 2.5
                    const bijuudama = player.dimension.spawnEntity("fox:bijudama", { x: x + dir.x * farAway, y: y - 0.5 + dir.y * farAway, z: z + dir.z * farAway })
                    const projectileJutsu = bijuudama.getComponent("minecraft:projectile")
                    if (projectileJutsu) projectileJutsu.owner = player
                    bijuudama.applyImpulse({ x: dir.x * launchSpeed, y: dir.y * launchSpeed, z: dir.z * launchSpeed })
                    trackBijuudama(player, bijuudama)
                }, cast)
                mc.system.runTimeout(() => {
                    if (!player.isValid()) return
                    player.setProperty("fox:attacks", 'none')
                }, end)
            }
        })

        //rasengan

        ev.itemComponentRegistry.registerCustomComponent(
            'fox:rasengan_custom', {
            onUse: data => {
                const player = data.source
                const item = data.itemStack
                if (isRising(player)) return
                if (isSealing(player)) return // as mãos estão nos selos de outro jutsu
                player.setProperty('fox:attacks', "rasengan")
                // só o último uso apaga, e só se ainda for o rasengan que está na mão
                if (rasengans.has(player.id)) mc.system.clearRun(rasengans.get(player.id))
                rasengans.set(player.id, mc.system.runTimeout(() => {
                    if (player.isValid() && player.getProperty('fox:attacks') === 'rasengan') player.setProperty('fox:attacks', "none")
                }, 20 * 15))

            },
            onHitEntity: data => {
                const player = data.attackingEntity
                const entity = data.hitEntity
                const item = data.itemStack
                const impulse = 20
                if (clash(player, entity)) return // contra um chidori
                if (player.getProperty('fox:attacks') != 'rasengan') return;
                if (absorbHit(entity, "rasengan", player)) { // Caminho Preta
                    player.setProperty('fox:attacks', 'none')
                    player.startItemCooldown("rasengan", Math.round(RASENGAN.cooldown * 20))
                    return
                }
                // com a Gunbai erguida, ele volta: quem é arremessado e ferido é quem o usou
                const back = sendBack(entity, "rasengan", player) ? { owner: player.id, by: entity } : undefined, struck = back ? player : entity
                const { x, z } = player.getViewDirection(), way = back ? -1 : 1
                struck.applyKnockback(x * way, z * way, impulse, 0.2)
                
                player.startItemCooldown("rasengan", Math.round(RASENGAN.cooldown * 20))
                const { sizeOf, multiplier } = formRasengan(player)
                mc.system.runTimeout(() => {
                    if (player.isValid()) player.setProperty('fox:attacks', 'none')
                    if (!struck.isValid()) return
                    if (sizeOf > 1) burstRasengan(struck, sizeOf)
                    if (player.isValid()) asReturned(back, () => dealDamage(player, struck, RASENGAN.damage * (JUTSU_BOOST.modes ? multiplier : 1), "rasengan"))
                }, 5)
            }
        })
    }
)


let testing = false

mc.system.afterEvents.scriptEventReceive.subscribe((script) => {
    if (script.id == "fox:damageOn") {
        testing = !testing
    }
})
mc.system.runInterval(() => {
    if (testing === true) {
    }

})

// mc.world.afterEvents.itemUse.subscribe(
//     data => {
//         const user = data.source
//         const item = data.itemStack
//         if(item.typeId == 'minecraft:stick'){
//             user.applyKnockback(user.getViewDirection().x, user.getViewDirection().z, 5,user.getViewDirection().y *5)
//         }
//     })

// Quem saiu do mundo carregando a bijudama volta livre
mc.world.afterEvents.playerSpawn.subscribe(({ player }) => {
    if (player.getProperty("fox:attacks") === "bijudama") player.setProperty("fox:attacks", "none")
})
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => charging.delete(playerId))
