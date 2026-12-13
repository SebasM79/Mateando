# Mateando 🧉

**Mateando** es una aplicación web inteligente diseñada para solucionar los problemas típicos de una ronda de mates:
- Saber exactamente a quién le toca el siguiente mate.
- Evitar que la persona que tiene el mate "se duerma" o que el mate se enfríe, mediante un cronómetro con alarma sonora configurable.
- Permitir que los integrantes puedan bajarse de la ronda con el botón rojo **"No quiero más"**, quedando descartados de las vueltas siguientes.
- Configurar frecuencias de toma personalizadas (toma siempre, saltea 1 vuelta, saltea 2 vueltas).
- Manejar modalidades de ronda: **En círculo (secuencial)** o **Aleatoria sin repetición por vuelta**.
- Crear una **Nueva ronda**, repetir o editar una **Ronda guardada** o arrancar al instante con una **Ronda rápida**.

---

## 👤 Usuarios y flujo de pantallas

- **Ingreso por primera vez:** crear usuario con mail, apodo y contraseña (o "Continuar con Google").
- **Ya tengo usuario:** mail y contraseña, con "Mantener sesión iniciada" y "Olvidé mi contraseña".
- **Menú:** Nueva ronda, Ronda guardada (repetir / editar / eliminar) y Ronda rápida (cantidad de personas, cebador, tiempo y sonido).
- Cada usuario ve **sólo sus rondas guardadas**. Se guarda la configuración completa: participantes, cebador, frecuencias, tiempo, modalidad, termo y sonido.
- Todas las pantallas tienen botón **← Volver**. Si salís en plena mateada queda guardada y el menú ofrece **Reanudar** o **Descartar**.

---

## 🎨 Identidad Visual y Responsive Design
- **Fondo general:** Verde claro agua (`#d8efe9`) con ambientación de mate, yerba, bombilla y termo.
- **Botones de acción:** Verde manzana con tipografía blanca (`#ffffff`).
- **Botón de exclusión:** Rojo (`#e63946`) para "No quiero más".
- **Responsive:** Adaptable a computadoras, tablets y teléfonos celulares.

---

## 🚀 Cómo ejecutar la aplicación en tu PC

1. **Instalar dependencias:**
   ```bash
   pip install -r requirements.txt
   ```

2. **(Opcional) Crear `.env`** copiando `.env.example`. Sin `DATABASE_URL` se usa SQLite local (`mateando.db`). Sin Gmail configurado, el link de "Olvidé mi contraseña" se imprime en la consola.

3. **Iniciar el servidor:**
   ```bash
   python run.py
   ```

4. **Abrir en el navegador:** [http://localhost:8000](http://localhost:8000)

---

## ☁️ Producción en Vercel

Variables de entorno (Vercel → Project → Settings → Environment Variables):

| Variable | Para qué |
|---|---|
| `SESSION_SECRET` | Clave larga y aleatoria para firmar las sesiones (obligatoria) |
| `DATABASE_URL` | Postgres de Neon (Vercel → Storage → Neon la crea sola) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Ingreso con Google |
| `GMAIL_USER` / `GMAIL_APP_PASSWORD` | Mails de recuperación de contraseña |
| `PUBLIC_BASE_URL` | `https://mateando-mauve.vercel.app` |

En Google Cloud Console, el **URI de redireccionamiento autorizado** del cliente OAuth debe ser:
`https://mateando-mauve.vercel.app/api/auth/google/callback`
(y `http://localhost:8000/api/auth/google/callback` para probar en tu PC).
