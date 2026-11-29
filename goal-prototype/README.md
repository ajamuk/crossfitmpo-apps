# GOAL — juego en directo para eventos (prototipo)

Quiz con premios y castigos + votación del WOD para los eventos de CrossFit Metropolitano.
Los atletas entran desde el móvil con QR o código de 4 cifras, sin instalar nada.

| Ruta | Quién | Para qué |
|---|---|---|
| `/goal/` | Atletas (móvil) | Entrar con código, responder y votar |
| `/goal/pantalla` | TV / proyector | QR, preguntas, resultados, votos en directo, clasificación |
| `/goal/admin` | Coach | Lista de participantes, lanzar preguntas, gestionar la votación (PIN) |

## Cómo se juega
1. **Coach** → `/goal/admin`, mete el PIN y pega la lista de participantes (uno por línea).
2. **Pantalla** → `/goal/pantalla` en la TV: sale el QR y el código.
3. **Atletas** escanean, eligen su nombre de la lista y entran.
4. **Quiz**: el coach lanza preguntas. Se revelan al acabar el tiempo o cuando todos han respondido.
   - Acierto: 100 pts + hasta 50 por rapidez. El más rápido gana un **premio** aleatorio.
   - Fallo o sin respuesta: **castigo** aleatorio (ejercicio), visible en su móvil y en la pantalla.
5. **Votación WOD** en 3 rondas: ejercicios (cada uno vota N de la lista) → repeticiones de los ganadores → formato. Resultado en pantalla.

Las preguntas, castigos, premios, ejercicios, repeticiones y formatos se editan desde el panel del coach.

## Arrancar
```bash
npm install
ADMIN_PIN=1234 npm start      # http://localhost:3070/goal/
```

Variables de entorno:
- `PORT` (3070), `BASE_PATH` (`/goal`), `ADMIN_PIN` (`1234`, cámbialo)
- `PUBLIC_URL`: dominio público para el QR (p. ej. `https://metrotools.tudominio.com`). Si no se pone, se usa el host de la petición.

## Desplegar en el VPS (detrás de nginx, bajo `/goal`)
```bash
pm2 start server.js --name goal --update-env   # con ADMIN_PIN y PUBLIC_URL exportados
```
```nginx
location /goal/ {
    proxy_pass http://127.0.0.1:3070;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;     # necesario para WebSockets
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

## Limitaciones del prototipo
- Estado en memoria: un evento a la vez; si se reinicia el servidor se pierde la partida.
- Sin cuentas: los jugadores se identifican eligiendo su nombre de la lista (se puede "Liberar" un nombre desde el panel).
