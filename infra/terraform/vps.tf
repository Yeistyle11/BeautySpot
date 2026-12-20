# La VPS de la demo. Ya existe y se adopta con el bloque import: Terraform la
# lee, no la compra ni la reinstala.
import {
  to = hostinger_vps.demo
  id = var.vps_id
}

resource "hostinger_vps" "demo" {
  data_center_id = var.vps_data_center_id
  template_id    = var.vps_template_id
  hostname       = "srv2078707.hstgr.cloud"
  # El provider lo exige, pero en una VPS importada solo cuenta al comprar:
  # está en ignore_changes.
  plan = "KVM 2"

  lifecycle {
    # Destruirla cancela la suscripción en Hostinger y se pierde el disco.
    prevent_destroy = true

    # Cambiar cualquiera de estos campos reinstala el sistema (template_id) o
    # cancela la VPS y compra otra (plan, data_center_id, password). Los demás
    # solo tienen efecto al comprar o reinstalar.
    ignore_changes = [
      template_id,
      data_center_id,
      plan,
      password,
      payment_method_id,
      post_install_script_id,
      ssh_key_ids,
    ]
  }
}
