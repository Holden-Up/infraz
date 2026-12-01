// Google Cloud reference content. See aws.js for the format.
export default {
  google_compute_network: {
    about: 'A global VPC network. Add your own subnetworks for control over address ranges.',
    samples: [
      ['Custom subnets', `resource "google_compute_network" "main" {
  name                    = "main"
  auto_create_subnetworks = false
}`],
      ['Automatic subnets', `resource "google_compute_network" "auto" {
  name                    = "auto"
  auto_create_subnetworks = true
}`],
    ],
  },
  google_compute_subnetwork: {
    about: 'A regional address range inside a network.',
    samples: [
      ['Basic', `resource "google_compute_subnetwork" "main" {
  name          = "main"
  network       = google_compute_network.main.id
  ip_cidr_range = "10.10.0.0/24"
  region        = "us-central1"
}`],
      ['Private, with ranges for GKE', `resource "google_compute_subnetwork" "gke" {
  name                     = "gke"
  network                  = google_compute_network.main.id
  ip_cidr_range            = "10.20.0.0/22"
  region                   = "us-central1"
  private_ip_google_access = true

  secondary_ip_range {
    range_name    = "pods"
    ip_cidr_range = "10.64.0.0/16"
  }

  secondary_ip_range {
    range_name    = "services"
    ip_cidr_range = "10.65.0.0/20"
  }
}`],
    ],
    links: [['google_compute_network', 'network = google_compute_network.main.id']],
  },
  google_compute_firewall: {
    about: 'Allow or deny rules for traffic in a network.',
    samples: [
      ['HTTPS from anywhere', `resource "google_compute_firewall" "main" {
  name          = "allow-https"
  network       = google_compute_network.main.name
  source_ranges = ["0.0.0.0/0"]
  target_tags   = ["web"]

  allow {
    protocol = "tcp"
    ports    = ["443"]
  }
}`],
      ['Between service accounts', `resource "google_compute_firewall" "internal" {
  name                    = "allow-app"
  network                 = google_compute_network.main.name
  source_service_accounts = [google_service_account.main.email]
  target_service_accounts = [google_service_account.main.email]

  allow {
    protocol = "tcp"
    ports    = ["8080"]
  }
}`],
    ],
    links: [
      ['google_compute_network', 'network = google_compute_network.main.name'],
      ['google_service_account', 'target_service_accounts = [google_service_account.main.email]'],
    ],
  },
  google_compute_router: {
    about: 'Dynamic routing for a network. Cloud NAT is configured on it.',
    samples: [
      ['Router', `resource "google_compute_router" "main" {
  name    = "main"
  network = google_compute_network.main.name
  region  = "us-central1"
}`],
      ['Cloud NAT for private instances', `resource "google_compute_router_nat" "main" {
  name                               = "main"
  router                             = google_compute_router.main.name
  region                             = google_compute_router.main.region
  nat_ip_allocate_option             = "AUTO_ONLY"
  source_subnetwork_ip_ranges_to_nat = "ALL_SUBNETWORKS_ALL_IP_RANGES"
}`],
    ],
    links: [['google_compute_network', 'network = google_compute_network.main.name']],
  },
  google_compute_instance: {
    about: 'A virtual machine.',
    samples: [
      ['Private instance', `resource "google_compute_instance" "main" {
  name         = "app"
  machine_type = "e2-small"
  zone         = "us-central1-a"
  tags         = ["web"]

  boot_disk {
    initialize_params {
      image = "debian-cloud/debian-12"
    }
  }

  network_interface {
    subnetwork = google_compute_subnetwork.main.id
  }

  service_account {
    email  = google_service_account.main.email
    scopes = ["cloud-platform"]
  }
}`],
      ['With a public IP', `resource "google_compute_instance" "public" {
  name         = "bastion"
  machine_type = "e2-micro"
  zone         = "us-central1-a"

  boot_disk {
    initialize_params {
      image = "debian-cloud/debian-12"
    }
  }

  network_interface {
    network = google_compute_network.auto.id

    access_config {}
  }
}`],
    ],
    links: [
      ['google_compute_subnetwork', 'subnetwork = google_compute_subnetwork.main.id'],
      ['google_compute_network', 'network = google_compute_network.auto.id'],
      ['google_service_account', 'email  = google_service_account.main.email'],
    ],
  },
  google_container_cluster: {
    about: 'A managed Kubernetes (GKE) cluster.',
    samples: [
      ['With a separate node pool', `resource "google_container_cluster" "main" {
  name       = "app"
  location   = "us-central1"
  network    = google_compute_network.main.name
  subnetwork = google_compute_subnetwork.gke.name

  # No default node pool: nodes come from the pool below.
  initial_node_count = 0

  ip_allocation_policy {
    cluster_secondary_range_name  = "pods"
    services_secondary_range_name = "services"
  }
}

resource "google_container_node_pool" "main" {
  name       = "main"
  cluster    = google_container_cluster.main.name
  location   = google_container_cluster.main.location
  node_count = 1

  node_config {
    machine_type    = "e2-standard-2"
    service_account = google_service_account.main.email
    oauth_scopes    = ["https://www.googleapis.com/auth/cloud-platform"]
  }
}`],
      ['Autopilot', `resource "google_container_cluster" "autopilot" {
  name             = "autopilot"
  location         = "us-central1"
  enable_autopilot = true
}`],
    ],
    links: [
      ['google_compute_network', 'network = google_compute_network.main.name'],
      ['google_compute_subnetwork', 'subnetwork = google_compute_subnetwork.gke.name'],
      ['google_service_account', 'service_account = google_service_account.main.email'],
    ],
  },
  google_cloud_run_v2_service: {
    about: 'Runs a container that scales with requests, down to zero.',
    samples: [
      ['Basic', `resource "google_cloud_run_v2_service" "main" {
  name     = "api"
  location = "us-central1"

  template {
    service_account = google_service_account.main.email

    containers {
      image = "us-docker.pkg.dev/cloudrun/container/hello"

      env {
        name  = "TOPIC"
        value = google_pubsub_topic.main.id
      }
    }
  }
}`],
      ['Reach a private network', `resource "google_cloud_run_v2_service" "private" {
  name     = "private-api"
  location = "us-central1"

  template {
    containers {
      image = "us-docker.pkg.dev/cloudrun/container/hello"

      env {
        name  = "REDIS_HOST"
        value = google_redis_instance.main.host
      }
    }

    vpc_access {
      egress = "PRIVATE_RANGES_ONLY"

      network_interfaces {
        network    = google_compute_network.main.id
        subnetwork = google_compute_subnetwork.main.id
      }
    }
  }
}`],
    ],
    links: [
      ['google_service_account', 'service_account = google_service_account.main.email'],
      ['google_pubsub_topic', 'value = google_pubsub_topic.main.id'],
      ['google_redis_instance', 'value = google_redis_instance.main.host'],
      ['google_compute_subnetwork', 'subnetwork = google_compute_subnetwork.main.id'],
    ],
  },
  google_cloudfunctions2_function: {
    about: 'Code that runs on HTTP requests or events. Source comes from a storage bucket.',
    samples: [
      ['HTTP function', `resource "google_storage_bucket_object" "source" {
  name   = "function.zip"
  bucket = google_storage_bucket.main.name
  source = "function.zip"
}

resource "google_cloudfunctions2_function" "main" {
  name     = "hello"
  location = "us-central1"

  build_config {
    runtime     = "nodejs22"
    entry_point = "handler"

    source {
      storage_source {
        bucket = google_storage_bucket.main.name
        object = google_storage_bucket_object.source.name
      }
    }
  }

  service_config {
    available_memory      = "256M"
    service_account_email = google_service_account.main.email
  }
}`],
      ['Triggered by Pub/Sub', `resource "google_cloudfunctions2_function" "consumer" {
  name     = "consumer"
  location = "us-central1"

  build_config {
    runtime     = "python313"
    entry_point = "handle"

    source {
      storage_source {
        bucket = google_storage_bucket.main.name
        object = google_storage_bucket_object.source.name
      }
    }
  }

  event_trigger {
    event_type   = "google.cloud.pubsub.topic.v1.messagePublished"
    pubsub_topic = google_pubsub_topic.main.id
  }
}`],
    ],
    links: [
      ['google_storage_bucket', 'bucket = google_storage_bucket.main.name'],
      ['google_service_account', 'service_account_email = google_service_account.main.email'],
      ['google_pubsub_topic', 'pubsub_topic = google_pubsub_topic.main.id'],
    ],
  },
  google_storage_bucket: {
    about: 'Object storage.',
    samples: [
      ['Private bucket', `resource "google_storage_bucket" "main" {
  name     = "my-app-assets-example"
  location = "US"

  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
}`],
      ['Versioned, your own key, expiry', `resource "google_storage_bucket" "archive" {
  name     = "my-app-archive-example"
  location = "us-central1"

  uniform_bucket_level_access = true

  versioning {
    enabled = true
  }

  encryption {
    default_kms_key_name = google_kms_crypto_key.main.id
  }

  lifecycle_rule {
    condition {
      age = 365
    }
    action {
      type = "Delete"
    }
  }
}

resource "google_kms_crypto_key" "main" {
  name     = "storage"
  key_ring = google_kms_key_ring.main.id
}`],
    ],
    links: [
      ['google_kms_key_ring', `resource "google_kms_crypto_key" "main" {
  name     = "storage"
  key_ring = google_kms_key_ring.main.id
}

# then, inside the bucket:
#   encryption {
#     default_kms_key_name = google_kms_crypto_key.main.id
#   }`],
      ['google_service_account', `resource "google_storage_bucket_iam_member" "reader" {
  bucket = google_storage_bucket.main.name
  role   = "roles/storage.objectViewer"
  member = "serviceAccount:\${google_service_account.main.email}"
}`],
    ],
  },
  google_sql_database_instance: {
    about: 'A managed MySQL, PostgreSQL or SQL Server instance (Cloud SQL).',
    samples: [
      ['PostgreSQL with a database', `resource "google_sql_database_instance" "main" {
  name             = "app"
  database_version = "POSTGRES_16"
  region           = "us-central1"

  settings {
    tier = "db-f1-micro"
  }
}

resource "google_sql_database" "app" {
  name     = "app"
  instance = google_sql_database_instance.main.name
}`],
      ['Private IP only', `resource "google_sql_database_instance" "private" {
  name             = "app-private"
  database_version = "POSTGRES_16"
  region           = "us-central1"

  settings {
    tier = "db-custom-2-7680"

    ip_configuration {
      ipv4_enabled    = false
      private_network = google_compute_network.main.id
    }
  }

  # Requires private services access to be set up on the network first.
}`],
    ],
    links: [['google_compute_network', 'private_network = google_compute_network.main.id']],
  },
  google_redis_instance: {
    about: 'A managed Redis cache (Memorystore).',
    samples: [
      ['On your network', `resource "google_redis_instance" "main" {
  name               = "cache"
  region             = "us-central1"
  memory_size_gb     = 1
  authorized_network = google_compute_network.main.id
}`],
      ['Highly available', `resource "google_redis_instance" "ha" {
  name           = "cache-ha"
  region         = "us-central1"
  tier           = "STANDARD_HA"
  memory_size_gb = 5
}`],
    ],
    links: [['google_compute_network', 'authorized_network = google_compute_network.main.id']],
  },
  google_bigquery_dataset: {
    about: 'A container for BigQuery tables and views.',
    samples: [
      ['Dataset with a table', `resource "google_bigquery_dataset" "main" {
  dataset_id = "analytics"
  location   = "US"
}

resource "google_bigquery_table" "events" {
  dataset_id = google_bigquery_dataset.main.dataset_id
  table_id   = "events"

  schema = jsonencode([
    { name = "id", type = "STRING", mode = "REQUIRED" },
    { name = "created_at", type = "TIMESTAMP", mode = "NULLABLE" },
  ])
}`],
      ['Grant a service account access', `resource "google_bigquery_dataset_iam_member" "writer" {
  dataset_id = google_bigquery_dataset.main.dataset_id
  role       = "roles/bigquery.dataEditor"
  member     = "serviceAccount:\${google_service_account.main.email}"
}`],
    ],
    links: [['google_service_account', 'member     = "serviceAccount:\${google_service_account.main.email}"']],
  },
  google_pubsub_topic: {
    about: 'A channel that publishers send messages to.',
    samples: [
      ['Basic', `resource "google_pubsub_topic" "main" {
  name = "events"
}`],
      ['Keep messages for a day', `resource "google_pubsub_topic" "retained" {
  name                       = "retained"
  message_retention_duration = "86400s"
}`],
    ],
  },
  google_pubsub_subscription: {
    about: 'Receives the messages of a topic, by pulling or by push.',
    samples: [
      ['Pull', `resource "google_pubsub_subscription" "main" {
  name  = "events-worker"
  topic = google_pubsub_topic.main.id
}`],
      ['Push to Cloud Run', `resource "google_pubsub_subscription" "push" {
  name  = "events-push"
  topic = google_pubsub_topic.main.id

  push_config {
    push_endpoint = google_cloud_run_v2_service.main.uri

    oidc_token {
      service_account_email = google_service_account.main.email
    }
  }
}`],
    ],
    links: [
      ['google_pubsub_topic', 'topic = google_pubsub_topic.main.id'],
      ['google_cloud_run_v2_service', 'push_endpoint = google_cloud_run_v2_service.main.uri'],
      ['google_service_account', 'service_account_email = google_service_account.main.email'],
    ],
  },
  google_dns_managed_zone: {
    about: 'The DNS records of a domain (Cloud DNS).',
    samples: [
      ['Public zone', `resource "google_dns_managed_zone" "main" {
  name     = "example"
  dns_name = "example.com."
}`],
      ['Private zone for a network', `resource "google_dns_managed_zone" "internal" {
  name       = "internal"
  dns_name   = "internal.example.com."
  visibility = "private"

  private_visibility_config {
    networks {
      network_url = google_compute_network.main.id
    }
  }
}`],
    ],
    links: [
      ['google_compute_network', 'network_url = google_compute_network.main.id'],
      ['google_compute_instance', `resource "google_dns_record_set" "app" {
  managed_zone = google_dns_managed_zone.main.name
  name         = "app.\${google_dns_managed_zone.main.dns_name}"
  type         = "A"
  ttl          = 300
  rrdatas      = [google_compute_instance.public.network_interface[0].access_config[0].nat_ip]
}`],
    ],
  },
  google_service_account: {
    about: 'An identity for workloads. Grant it roles, then attach it to compute resources.',
    samples: [
      ['Account', `resource "google_service_account" "main" {
  account_id   = "app-runtime"
  display_name = "App runtime"
}`],
      ['Grant a project role', `resource "google_project_iam_member" "logs" {
  project = var.project_id
  role    = "roles/logging.logWriter"
  member  = "serviceAccount:\${google_service_account.main.email}"
}

variable "project_id" {
  type = string
}`],
    ],
  },
  google_kms_key_ring: {
    about: 'A group of encryption keys in one location.',
    samples: [
      ['Key ring with a rotating key', `resource "google_kms_key_ring" "main" {
  name     = "app"
  location = "us-central1"
}

resource "google_kms_crypto_key" "rotating" {
  name            = "rotating"
  key_ring        = google_kms_key_ring.main.id
  rotation_period = "7776000s"
}`],
    ],
  },
};
