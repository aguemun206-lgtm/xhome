# XHouse

Ruleta personalizable en rojo y negro.

## Uso

Abre `index.html` en tu navegador e ingresa la contraseña (`2208`).
Luego agrega, edita o elimina tus propias opciones y pulsa **GIRAR**.

## Características

- Ruleta animada con selección al azar.
- Lista de opciones editable (hasta 200 opciones, 120 caracteres c/u). Permite pegar varias de una vez, una por línea.
- Temporizador personalizable (presets 1/3/5/10 min o minutos y segundos a medida), con barra de progreso y aviso sonoro al terminar.
- Las opciones y la duración del temporizador se guardan automáticamente en `localStorage` del navegador (solo en este dispositivo).
- Pantalla de contraseña básica en el lado del cliente.

## Sincronización entre dispositivos

La sección **«Sincronizar entre móvil y PC»** permite guardar las opciones en `options.json` de este repositorio:

1. Crea un [fine-grained token](https://github.com/settings/personal-access-tokens/new) con acceso **solo a `xhome`** y permiso **Contents: Read and write**.
2. Pégalo en la página y pulsa **Conectar** (se guarda únicamente en ese navegador, nunca en el repositorio).
3. Repite la conexión una vez en cada dispositivo. Los cambios se suben y descargan automáticamente.

También hay un botón **«Copiar enlace con mis opciones»** para llevar las opciones a otro dispositivo sin token.

## Privacidad

La contraseña de la página es una protección básica y está en el código fuente.
No se guarda ningún token en el repositorio; si quieres restringir el acceso de verdad, mantén este repositorio como **privado** en GitHub (requiere plan Pro/Team para GitHub Pages).
