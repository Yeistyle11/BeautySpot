variable "vps_id" {
  description = "Id numérico de la VPS en Hostinger."
  type        = string
}

variable "vps_data_center_id" {
  description = "Centro de datos donde está la VPS. No se cambia: Terraform lo ignora."
  type        = number
}

variable "vps_template_id" {
  description = "Plantilla del sistema operativo instalado. No se cambia: Terraform la ignora."
  type        = number
}
