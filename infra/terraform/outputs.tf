output "vps_ipv4" {
  description = "IP pública de la VPS, la que apuntan los registros A del dominio."
  value       = hostinger_vps.demo.ipv4_address
}
