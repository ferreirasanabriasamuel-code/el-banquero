# android-definitiva — proyecto Android de la versión definitiva

APK y AAB de **El Banquero** (juego completo, sin límite de rondas impuesto:
al empezar la partida se eligen 30 rondas, 50 rondas o ∞).

- `applicationId`: `com.elbanquero` — el mismo en el APK y en el AAB; convive
  en el mismo celular con la versión de prueba (`com.elbanquero.prueba`).
- `versionCode` 1 / `versionName` "1.0" (sistema de versiones de Android
  intacto; para Play puede subirse antes del primer envío si se quiere).
- Íconos lanzador: se copian desde `android/app/src/main/res/mipmap-*` (lo
  hace el workflow, para no duplicar binarios).
- Keystore del APK: reutiliza `android/keystore/prueba.keystore` (clave
  fija, permite instalar encima de versiones anteriores sin desinstalar).

## Dos sabores, el mismo juego

| Sabor | Comando | targetSdk | Uso |
|---|---|---|---|
| `directo` | `assembleDirectoRelease` | 34 | APK de distribución directa: el comportamiento actual, intacto en todos los Android |
| `play` | `bundlePlayRelease` | 36 | AAB para Google Play: Play exige API 36 para apps nuevas desde el 31/08/2026 |

Por qué dos sabores: con targetSdk 35+ Android 15/16 fuerza el borde a
borde (en Android 16 ya no hay opt-out) y activa el atrás predictivo. Para
conservar el diseño y el comportamiento actuales:

- `MainActivity` recorta el WebView a las barras del sistema (insets):
  en Android 15+ el tablero queda exactamente donde está hoy. Con
  targetSdk 34 (APK directo) la ventana nunca queda bajo las barras, los
  insets son 0 y no cambia nada.
- `android:enableOnBackInvokedCallback="false"` conserva el botón atrás
  clásico del WebView (el atrás predictivo queda desactivado).
- `android:appCategory="game"`: Android 16 ignora el bloqueo de orientación
  en pantallas grandes (sw600dp+) salvo para juegos; con esta marca el
  retrato fijo se conserva también en tablets.

## Empaquetado

El juego completo vive en la **raíz del repo** (`index.html`, `css/`, `js/`,
`img/`, `fonts/`, `sfx/`). El workflow `.github/workflows/apk.yml` lo copia a
`app/src/main/assets/www/` antes de compilar (sin `sw.js`, que no aplica en
WebView). No se copian `version-prueba/`, `android/`, README ni zips.

## Compilación local

```bash
cp ../android/keystore/prueba.keystore.b64 keystore/
base64 -d keystore/prueba.keystore.b64 > keystore/prueba.keystore
gradle -p . assembleDirectoRelease
# → app/build/outputs/apk/directo/release/app-directo-release.apk
gradle -p . bundlePlayRelease
# → app/build/outputs/bundle/playRelease/app-play-release.aab
```

AGP 8.13.2 pide Gradle 8.13 o mayor y JDK 17+ (el workflow usa Gradle
8.14.3 y Java 17), con la plataforma Android 36 y build-tools instalados.

## Firma del AAB y GitHub Secrets

El APK directo se firma **siempre** con `keystore/prueba.keystore` (la clave
actual: los APK nuevos se instalan encima de los anteriores). El AAB de
Play se firma con una upload key que vive en GitHub Secrets — nunca en el
repo. Los cuatro secrets:

| Secret | Contenido |
|---|---|
| `PLAY_UPLOAD_KEYSTORE_B64` | el keystore `.jks`/`.keystore` en base64 (`base64 -w0 upload-play.jks`) |
| `PLAY_UPLOAD_KEYSTORE_PASSWORD` | contraseña del keystore |
| `PLAY_UPLOAD_KEY_ALIAS` | alias de la clave (p. ej. `elbanquero`) |
| `PLAY_UPLOAD_KEY_PASSWORD` | contraseña de la clave |

Con los cuatro configurados, el workflow compila `bundlePlayRelease
-PplayUploadSigning` y el AAB queda firmado con esa upload key. Si falta
alguno, el AAB se firma con la clave actual del APK y la corrida lo avisa
con una advertencia (el sistema queda listo: al configurar los secrets, el
siguiente push ya firma con la upload key).

Generar una upload key dedicada (recomendado, una sola vez):

```bash
keytool -genkeypair -v -keystore upload-play.jks -alias elbanquero \
  -keyalg RSA -keysize 2048 -validity 10950
base64 -w0 upload-play.jks   # → valor de PLAY_UPLOAD_KEYSTORE_B64
```

### Play App Signing (lo que hay que saber antes del primer envío)

- Para apps nuevas, Google Play aplica **Play App Signing**: la clave con
  la que Play firma las instalaciones la gestiona Google; la upload key sólo
  autentica las subidas del desarrollador.
- Consecuencia inevitable: quien tenga instalado el APK directo no puede
  actualizar a la versión de Play sin desinstalar antes (firmas distintas,
  mismo paquete). Es una única vez — y al desinstalar se pierden las
  partidas guardadas del juego (localStorage). Avisar a los jugadores.
- Si se pierde la upload key, se puede pedir su reset desde Play Console
  (Soporte) sin perder la app ni su historial.
- La clave actual del APK (RSA-2048, válida hasta 2054) es técnicamente
  válida como upload key, pero vive en el repo: lo limpio para Play es una
  clave dedicada guardada sólo en Secrets.

## CI (GitHub Actions)

`.github/workflows/apk.yml` (push a main con cambios en el juego o el
proyecto, y manual con workflow_dispatch):

1. **APK directo** (`assembleDirectoRelease`): artefacto `el-banquero-apk`
   + publicación en el Release estable `definitiva-apk` (enlace
   permanente, como siempre).
2. **AAB de Play** (`bundlePlayRelease`): artefacto descargable
   `el-banquero-aab`. No se publica en Google Play ni en Releases.
