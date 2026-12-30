// A esfera da bijudama antes do disparo (e a do Shukaku também em voo): é o próprio modelo dela, na entidade fox:bijudama_carga,
// que muda de lugar e de tamanho a cada tick. Se algo a deixar para trás, ela some sozinha (timer da entidade).
const MODEL_RADIUS = 0.875 // raio do modelo no tamanho 1, em blocos
const MODEL_CENTER = 0.5   // altura do centro do modelo

export function createBall(dim) {
    let entity
    return {
        show(pos, radius) {
            const place = { ...pos, y: pos.y - MODEL_CENTER }
            try {
                if (!entity) entity = dim.spawnEntity("fox:bijudama_carga", place)
                else if (entity.isValid()) entity.teleport(place, { keepVelocity: false })
                if (entity.isValid()) entity.setProperty("fox:tamanho", Math.max(0, Math.min(8, radius / MODEL_RADIUS)))
            } catch { } // chunk não carregado
        },
        remove() { try { if (entity?.isValid()) entity.remove() } catch { } },
    }
}
