# Registros DNS de appbeautyspot.com. Cada entrada es un registro propio: lo
# que no esté aquí, Terraform no lo toca. Ninguno usa overwrite, que
# reemplazaría los registros del mismo nombre y tipo que existan.
locals {
  zona = "appbeautyspot.com"

  registros_dns = {
    # Web: la demo y el dominio apuntan a la VPS.
    raiz_a = { name = "@", type = "A", value = hostinger_vps.demo.ipv4_address, ttl = 300 }
    demo_a = { name = "demo", type = "A", value = hostinger_vps.demo.ipv4_address, ttl = 300 }
    www    = { name = "www", type = "CNAME", value = "appbeautyspot.com", ttl = 300 }

    # Correo de Hostinger: entrega, remitentes autorizados y firma.
    mx_1         = { name = "@", type = "MX", value = "5 mx1.hostinger.com", ttl = 14400 }
    mx_2         = { name = "@", type = "MX", value = "10 mx2.hostinger.com", ttl = 14400 }
    spf          = { name = "@", type = "TXT", value = "v=spf1 include:_spf.mail.hostinger.com ~all", ttl = 3600 }
    dmarc        = { name = "_dmarc", type = "TXT", value = "v=DMARC1; p=none", ttl = 3600 }
    dkim_a       = { name = "hostingermail-a._domainkey", type = "CNAME", value = "hostingermail-a.dkim.mail.hostinger.com", ttl = 300 }
    dkim_b       = { name = "hostingermail-b._domainkey", type = "CNAME", value = "hostingermail-b.dkim.mail.hostinger.com", ttl = 300 }
    dkim_c       = { name = "hostingermail-c._domainkey", type = "CNAME", value = "hostingermail-c.dkim.mail.hostinger.com", ttl = 300 }
    autodiscover = { name = "autodiscover", type = "CNAME", value = "autodiscover.mail.hostinger.com", ttl = 300 }
    autoconfig   = { name = "autoconfig", type = "CNAME", value = "autoconfig.mail.hostinger.com", ttl = 300 }
  }
}

# Los registros ya existen: se adoptan tal cual.
import {
  for_each = local.registros_dns
  to       = hostinger_dns_record.registro[each.key]
  id       = "${local.zona}|${each.value.name}|${each.value.type}|${each.value.value}"
}

resource "hostinger_dns_record" "registro" {
  for_each = local.registros_dns

  zone  = local.zona
  name  = each.value.name
  type  = each.value.type
  value = each.value.value
  ttl   = each.value.ttl
}
