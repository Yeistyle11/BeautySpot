# Infraestructura en Hostinger

Terraform gestiona lo que se contrata y configura en Hostinger. Lo que corre
dentro del servidor (Docker, Caddy, ufw, copias, vigilancia) está en
[DEPLOY.md](../../DEPLOY.md).

| Recurso              | Qué es                                                        |
| -------------------- | ------------------------------------------------------------- |
| `hostinger_vps.demo` | La VPS de la demo (KVM 2, Ubuntu 24.04 con Docker), importada |

Provider: `hostinger/hostinger` 0.1.23, fijado en `versions.tf` y en
`.terraform.lock.hcl`.

## Protecciones

En este provider, varias operaciones sobre la VPS no se pueden deshacer:

- `destroy` **cancela la suscripción** en Hostinger y se pierde el disco.
- Cambiar `template_id` **reinstala el sistema operativo** y borra el disco.
- Cambiar `plan`, `data_center_id` o `password` **cancela la VPS y compra otra**.

Por eso `hostinger_vps.demo` lleva `prevent_destroy` y ignora esos campos
(`ignore_changes`). Un cambio de plan o de sistema se hace desde el panel de
Hostinger, no desde aquí.

Regla de uso: nunca `terraform apply` sin haber leído antes el `terraform plan`.
Si el plan muestra `to add`, `to change` o `to destroy` distinto de 0 y no se
esperaba, se para ahí.

## Uso

El token se crea en el panel de Hostinger (perfil → API) y solo vive en la
variable de entorno de la terminal; nunca en un fichero:

```powershell
$env:HOSTINGER_API_TOKEN = "<token>"
cd infra/terraform
terraform init
terraform plan "-out=cambios.tfplan"
terraform apply cambios.tfplan
```

En PowerShell, `-out=` va entre comillas: sin ellas parte el argumento en el
punto.

## Estado

`terraform.tfstate` se queda en el equipo de quien administra: no va a git
(guarda ids, IPs y lo que devuelva la API). Tras cada `apply`, copia fuera del
repositorio. Si se pierde, se reconstruye con `terraform plan` y `apply`: el
bloque `import` de `vps.tf` vuelve a adoptar la VPS sin tocarla.
