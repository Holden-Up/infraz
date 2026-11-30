// Starter projects for "New project". Provider setup only: you type the rest.

const tf = (provider, source, version) => `terraform {
  required_version = ">= 1.5"

  required_providers {
    ${provider} = {
      source  = "${source}"
      version = "${version}"
    }
  }
}
`;

export const TEMPLATES = {
  blank: {
    label: 'Blank',
    detail: 'One empty main.tf',
    files: { 'main.tf': '' },
  },
  aws: {
    label: 'AWS',
    detail: 'Provider, region variable, outputs',
    files: {
      'main.tf': `${tf('aws', 'hashicorp/aws', '~> 5.0')}
provider "aws" {
  region = var.region
}

# Start typing a resource, for example: aws_vpc
`,
      'variables.tf': `variable "region" {
  type    = string
  default = "us-east-1"
}
`,
      'outputs.tf': '',
    },
  },
  google: {
    label: 'Google Cloud',
    detail: 'Provider, project and region variables',
    files: {
      'main.tf': `${tf('google', 'hashicorp/google', '~> 5.0')}
provider "google" {
  project = var.project_id
  region  = var.region
}

# Start typing a resource, for example: google_compute_network
`,
      'variables.tf': `variable "project_id" {
  type = string
}

variable "region" {
  type    = string
  default = "us-central1"
}
`,
      'outputs.tf': '',
    },
  },
  azurerm: {
    label: 'Azure',
    detail: 'Provider, location variable, outputs',
    files: {
      'main.tf': `${tf('azurerm', 'hashicorp/azurerm', '~> 4.0')}
provider "azurerm" {
  features {}
}

# Start typing a resource, for example: azurerm_resource_group
`,
      'variables.tf': `variable "location" {
  type    = string
  default = "westeurope"
}
`,
      'outputs.tf': '',
    },
  },
};
