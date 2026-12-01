// Azure reference content. See aws.js for the format.
const RG = `  resource_group_name = azurerm_resource_group.main.name
  location            = azurerm_resource_group.main.location`;
const IN_RG = ['azurerm_resource_group', 'resource_group_name = azurerm_resource_group.main.name'];

export default {
  azurerm_resource_group: {
    about: 'The container every Azure resource belongs to.',
    samples: [
      ['Basic', `resource "azurerm_resource_group" "main" {
  name     = "app"
  location = "westeurope"
}`],
      ['Tagged', `resource "azurerm_resource_group" "tagged" {
  name     = "app-staging"
  location = "northeurope"

  tags = {
    environment = "staging"
  }
}`],
    ],
  },
  azurerm_virtual_network: {
    about: 'A private network. Subnets divide it.',
    samples: [
      ['Basic', `resource "azurerm_virtual_network" "main" {
  name = "main"
${RG}
  address_space = ["10.0.0.0/16"]
}`],
    ],
    links: [IN_RG],
  },
  azurerm_subnet: {
    about: 'An address range inside a virtual network.',
    samples: [
      ['Basic', `resource "azurerm_subnet" "main" {
  name                 = "main"
  resource_group_name  = azurerm_resource_group.main.name
  virtual_network_name = azurerm_virtual_network.main.name
  address_prefixes     = ["10.0.1.0/24"]
}`],
      ['Delegated to App Service', `resource "azurerm_subnet" "apps" {
  name                 = "apps"
  resource_group_name  = azurerm_resource_group.main.name
  virtual_network_name = azurerm_virtual_network.main.name
  address_prefixes     = ["10.0.2.0/24"]

  delegation {
    name = "app-service"

    service_delegation {
      name = "Microsoft.Web/serverFarms"
    }
  }
}`],
    ],
    links: [
      ['azurerm_virtual_network', 'virtual_network_name = azurerm_virtual_network.main.name'],
      ['azurerm_resource_group', 'resource_group_name  = azurerm_resource_group.main.name'],
    ],
  },
  azurerm_network_security_group: {
    about: 'Allow and deny rules for a subnet or network interface.',
    samples: [
      ['Allow HTTPS', `resource "azurerm_network_security_group" "main" {
  name = "web"
${RG}

  security_rule {
    name                       = "https"
    priority                   = 100
    direction                  = "Inbound"
    access                     = "Allow"
    protocol                   = "Tcp"
    source_port_range          = "*"
    destination_port_range     = "443"
    source_address_prefix      = "*"
    destination_address_prefix = "*"
  }
}`],
    ],
    links: [
      IN_RG,
      ['azurerm_subnet', `resource "azurerm_subnet_network_security_group_association" "main" {
  subnet_id                 = azurerm_subnet.main.id
  network_security_group_id = azurerm_network_security_group.main.id
}`],
      ['azurerm_network_interface', `resource "azurerm_network_interface_security_group_association" "main" {
  network_interface_id      = azurerm_network_interface.main.id
  network_security_group_id = azurerm_network_security_group.main.id
}`],
    ],
  },
  azurerm_public_ip: {
    about: 'An internet-facing IP address.',
    samples: [
      ['Static', `resource "azurerm_public_ip" "main" {
  name = "web"
${RG}
  allocation_method = "Static"
}`],
      ['Zone redundant', `resource "azurerm_public_ip" "zonal" {
  name = "web-zonal"
${RG}
  allocation_method = "Static"
  sku               = "Standard"
  zones             = ["1", "2", "3"]
}`],
    ],
    links: [IN_RG],
  },
  azurerm_lb: {
    about: 'A layer 4 load balancer. Pools, probes and rules are separate resources.',
    samples: [
      ['Public', `resource "azurerm_lb" "main" {
  name = "web"
${RG}
  sku = "Standard"

  frontend_ip_configuration {
    name                 = "public"
    public_ip_address_id = azurerm_public_ip.main.id
  }
}`],
      ['Internal', `resource "azurerm_lb" "internal" {
  name = "internal"
${RG}
  sku = "Standard"

  frontend_ip_configuration {
    name      = "private"
    subnet_id = azurerm_subnet.main.id
  }
}`],
    ],
    links: [
      IN_RG,
      ['azurerm_public_ip', 'public_ip_address_id = azurerm_public_ip.main.id'],
      ['azurerm_subnet', 'subnet_id = azurerm_subnet.main.id'],
      ['azurerm_network_interface', `resource "azurerm_lb_backend_address_pool" "web" {
  name            = "web"
  loadbalancer_id = azurerm_lb.main.id
}

resource "azurerm_network_interface_backend_address_pool_association" "web" {
  network_interface_id    = azurerm_network_interface.main.id
  ip_configuration_name   = "internal"
  backend_address_pool_id = azurerm_lb_backend_address_pool.web.id
}

resource "azurerm_lb_probe" "http" {
  name            = "http"
  loadbalancer_id = azurerm_lb.main.id
  port            = 80
}

resource "azurerm_lb_rule" "http" {
  name                           = "http"
  loadbalancer_id                = azurerm_lb.main.id
  protocol                       = "Tcp"
  frontend_port                  = 80
  backend_port                   = 80
  frontend_ip_configuration_name = "public"
  backend_address_pool_ids       = [azurerm_lb_backend_address_pool.web.id]
  probe_id                       = azurerm_lb_probe.http.id
}`],
    ],
  },
  azurerm_network_interface: {
    about: 'Connects a virtual machine to a subnet.',
    samples: [
      ['Private address', `resource "azurerm_network_interface" "main" {
  name = "app"
${RG}

  ip_configuration {
    name                          = "internal"
    subnet_id                     = azurerm_subnet.main.id
    private_ip_address_allocation = "Dynamic"
  }
}`],
      ['With a public IP', `resource "azurerm_network_interface" "public" {
  name = "bastion"
${RG}

  ip_configuration {
    name                          = "internal"
    subnet_id                     = azurerm_subnet.main.id
    private_ip_address_allocation = "Dynamic"
    public_ip_address_id          = azurerm_public_ip.zonal.id
  }
}`],
    ],
    links: [
      IN_RG,
      ['azurerm_subnet', 'subnet_id                     = azurerm_subnet.main.id'],
      ['azurerm_public_ip', 'public_ip_address_id          = azurerm_public_ip.zonal.id'],
    ],
  },
  azurerm_linux_virtual_machine: {
    about: 'A Linux virtual machine.',
    samples: [
      ['SSH key sign-in', `resource "azurerm_linux_virtual_machine" "main" {
  name = "app"
${RG}
  size                  = "Standard_B2s"
  admin_username        = "azureuser"
  network_interface_ids = [azurerm_network_interface.main.id]

  admin_ssh_key {
    username   = "azureuser"
    public_key = file("~/.ssh/id_rsa.pub")
  }

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.main.id]
  }

  os_disk {
    caching              = "ReadWrite"
    storage_account_type = "Standard_LRS"
  }

  source_image_reference {
    publisher = "Canonical"
    offer     = "ubuntu-24_04-lts"
    sku       = "server"
    version   = "latest"
  }
}`],
    ],
    links: [
      IN_RG,
      ['azurerm_network_interface', 'network_interface_ids = [azurerm_network_interface.main.id]'],
      ['azurerm_user_assigned_identity', 'identity_ids = [azurerm_user_assigned_identity.main.id]'],
    ],
  },
  azurerm_kubernetes_cluster: {
    about: 'A managed Kubernetes (AKS) cluster.',
    samples: [
      ['In your subnet, with monitoring', `resource "azurerm_kubernetes_cluster" "main" {
  name = "app"
${RG}
  dns_prefix = "app"

  default_node_pool {
    name           = "default"
    node_count     = 2
    vm_size        = "Standard_D2s_v5"
    vnet_subnet_id = azurerm_subnet.main.id
  }

  network_profile {
    network_plugin = "azure"
    service_cidr   = "10.100.0.0/16"
    dns_service_ip = "10.100.0.10"
  }

  identity {
    type = "SystemAssigned"
  }

  oms_agent {
    log_analytics_workspace_id = azurerm_log_analytics_workspace.main.id
  }
}`],
    ],
    links: [
      IN_RG,
      ['azurerm_subnet', 'vnet_subnet_id = azurerm_subnet.main.id'],
      ['azurerm_log_analytics_workspace', 'log_analytics_workspace_id = azurerm_log_analytics_workspace.main.id'],
      ['azurerm_container_registry', `resource "azurerm_role_assignment" "pull" {
  scope                = azurerm_container_registry.main.id
  role_definition_name = "AcrPull"
  principal_id         = azurerm_kubernetes_cluster.main.kubelet_identity[0].object_id
}`],
    ],
  },
  azurerm_container_registry: {
    about: 'A private registry for container images. The name must be globally unique.',
    samples: [
      ['Basic', `resource "azurerm_container_registry" "main" {
  name = "myappregistryexample"
${RG}
  sku = "Basic"
}`],
      ['Premium, no public access', `resource "azurerm_container_registry" "private" {
  name = "myappprivateexample"
${RG}
  sku                           = "Premium"
  public_network_access_enabled = false
}`],
    ],
    links: [IN_RG],
  },
  azurerm_service_plan: {
    about: 'The compute that web apps and function apps run on.',
    samples: [
      ['Linux', `resource "azurerm_service_plan" "main" {
  name = "app"
${RG}
  os_type  = "Linux"
  sku_name = "B1"
}`],
      ['Web app on the plan', `resource "azurerm_linux_web_app" "web" {
  name = "my-web-app-example"
${RG}
  service_plan_id           = azurerm_service_plan.main.id
  virtual_network_subnet_id = azurerm_subnet.apps.id

  site_config {}
}`],
    ],
    links: [IN_RG, ['azurerm_subnet', 'virtual_network_subnet_id = azurerm_subnet.apps.id']],
  },
  azurerm_linux_function_app: {
    about: 'Serverless functions. Needs a service plan and a storage account.',
    samples: [
      ['Node.js', `resource "azurerm_linux_function_app" "main" {
  name = "my-functions-example"
${RG}
  service_plan_id            = azurerm_service_plan.main.id
  storage_account_name       = azurerm_storage_account.main.name
  storage_account_access_key = azurerm_storage_account.main.primary_access_key

  site_config {
    application_stack {
      node_version = "22"
    }
  }

  app_settings = {
    SERVICEBUS_NAMESPACE = azurerm_servicebus_namespace.main.name
  }

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.main.id]
  }
}`],
    ],
    links: [
      IN_RG,
      ['azurerm_service_plan', 'service_plan_id            = azurerm_service_plan.main.id'],
      ['azurerm_storage_account', 'storage_account_name       = azurerm_storage_account.main.name'],
      ['azurerm_servicebus_namespace', 'SERVICEBUS_NAMESPACE = azurerm_servicebus_namespace.main.name'],
      ['azurerm_user_assigned_identity', 'identity_ids = [azurerm_user_assigned_identity.main.id]'],
    ],
  },
  azurerm_storage_account: {
    about: 'Storage for blobs, files, queues and tables. The name must be globally unique.',
    samples: [
      ['Locally redundant', `resource "azurerm_storage_account" "main" {
  name = "myappstorageexample"
${RG}
  account_tier             = "Standard"
  account_replication_type = "LRS"
}`],
      ['Geo-redundant, private', `resource "azurerm_storage_account" "geo" {
  name = "myappgeoexample"
${RG}
  account_tier                    = "Standard"
  account_replication_type        = "GRS"
  min_tls_version                 = "TLS1_2"
  allow_nested_items_to_be_public = false
}`],
    ],
    links: [IN_RG],
  },
  azurerm_storage_container: {
    about: 'A folder-like container for blobs in a storage account.',
    samples: [
      ['Private', `resource "azurerm_storage_container" "main" {
  name                  = "assets"
  storage_account_id    = azurerm_storage_account.main.id
  container_access_type = "private"
}`],
    ],
    links: [['azurerm_storage_account', 'storage_account_id    = azurerm_storage_account.main.id']],
  },
  azurerm_postgresql_flexible_server: {
    about: 'A managed PostgreSQL server.',
    samples: [
      ['With a database', `resource "azurerm_postgresql_flexible_server" "main" {
  name = "my-app-db-example"
${RG}
  version                = "16"
  sku_name               = "B_Standard_B1ms"
  storage_mb             = 32768
  administrator_login    = "app"
  administrator_password = var.db_password
  zone                   = "1"
}

resource "azurerm_postgresql_flexible_server_database" "app" {
  name      = "app"
  server_id = azurerm_postgresql_flexible_server.main.id
}

variable "db_password" {
  type      = string
  sensitive = true
}`],
    ],
    links: [IN_RG],
  },
  azurerm_cosmosdb_account: {
    about: 'A globally distributed database account.',
    samples: [
      ['Core (SQL) API', `resource "azurerm_cosmosdb_account" "main" {
  name = "my-app-cosmos-example"
${RG}
  offer_type = "Standard"

  consistency_policy {
    consistency_level = "Session"
  }

  geo_location {
    location          = azurerm_resource_group.main.location
    failover_priority = 0
  }
}

resource "azurerm_cosmosdb_sql_database" "app" {
  name                = "app"
  resource_group_name = azurerm_resource_group.main.name
  account_name        = azurerm_cosmosdb_account.main.name
}`],
    ],
    links: [IN_RG],
  },
  azurerm_key_vault: {
    about: 'Stores secrets, keys and certificates.',
    samples: [
      ['With role-based access', `data "azurerm_client_config" "current" {}

resource "azurerm_key_vault" "main" {
  name = "my-app-vault-example"
${RG}
  sku_name                   = "standard"
  tenant_id                  = data.azurerm_client_config.current.tenant_id
  rbac_authorization_enabled = true
}`],
    ],
    links: [
      IN_RG,
      ['azurerm_user_assigned_identity', `resource "azurerm_role_assignment" "secrets" {
  scope                = azurerm_key_vault.main.id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_user_assigned_identity.main.principal_id
}`],
    ],
  },
  azurerm_servicebus_namespace: {
    about: 'Managed message queues and topics.',
    samples: [
      ['With a queue and a topic', `resource "azurerm_servicebus_namespace" "main" {
  name = "my-app-bus-example"
${RG}
  sku = "Standard"
}

resource "azurerm_servicebus_queue" "jobs" {
  name         = "jobs"
  namespace_id = azurerm_servicebus_namespace.main.id
}

resource "azurerm_servicebus_topic" "events" {
  name         = "events"
  namespace_id = azurerm_servicebus_namespace.main.id
}`],
    ],
    links: [
      IN_RG,
      ['azurerm_user_assigned_identity', `resource "azurerm_role_assignment" "send" {
  scope                = azurerm_servicebus_namespace.main.id
  role_definition_name = "Azure Service Bus Data Sender"
  principal_id         = azurerm_user_assigned_identity.main.principal_id
}`],
    ],
  },
  azurerm_log_analytics_workspace: {
    about: 'Collects logs and metrics for querying.',
    samples: [
      ['30 days', `resource "azurerm_log_analytics_workspace" "main" {
  name = "app-logs"
${RG}
  sku               = "PerGB2018"
  retention_in_days = 30
}`],
      ['Application Insights on top', `resource "azurerm_application_insights" "app" {
  name = "app"
${RG}
  application_type = "web"
  workspace_id     = azurerm_log_analytics_workspace.main.id
}`],
    ],
    links: [
      IN_RG,
      ['azurerm_key_vault', `resource "azurerm_monitor_diagnostic_setting" "vault" {
  name                       = "vault-audit"
  target_resource_id         = azurerm_key_vault.main.id
  log_analytics_workspace_id = azurerm_log_analytics_workspace.main.id

  enabled_log {
    category = "AuditEvent"
  }
}`],
    ],
  },
  azurerm_user_assigned_identity: {
    about: 'An identity you can attach to resources and grant roles to, without passwords.',
    samples: [
      ['Basic', `resource "azurerm_user_assigned_identity" "main" {
  name = "app"
${RG}
}`],
      ['Read blobs in a storage account', `resource "azurerm_role_assignment" "blobs" {
  scope                = azurerm_storage_account.main.id
  role_definition_name = "Storage Blob Data Reader"
  principal_id         = azurerm_user_assigned_identity.main.principal_id
}`],
    ],
    links: [IN_RG, ['azurerm_storage_account', 'scope                = azurerm_storage_account.main.id']],
  },
};
