terraform {
  required_version = ">= 1.6.0"

  required_providers {
    hostinger = {
      source  = "hostinger/hostinger"
      version = "0.1.23"
    }
  }
}

# El token sale de la variable de entorno HOSTINGER_API_TOKEN; nunca va en el
# código ni en un .tfvars.
provider "hostinger" {}
