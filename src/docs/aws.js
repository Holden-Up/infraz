// AWS reference content. Each resource has working samples and the ways it connects to others.
// A link is [target type, HCL]. HCL is either arguments that appear in one of the samples,
// or whole blocks when a separate resource makes the connection.
export default {
  aws_vpc: {
    about: 'A private network. Subnets, security groups and gateways live inside it.',
    samples: [
      ['Basic', `resource "aws_vpc" "main" {
  cidr_block           = "10.0.0.0/16"
  enable_dns_hostnames = true

  tags = {
    Name = "main"
  }
}`],
      ['With IPv6', `resource "aws_vpc" "dual_stack" {
  cidr_block                       = "10.1.0.0/16"
  assign_generated_ipv6_cidr_block = true
}`],
    ],
  },
  aws_subnet: {
    about: 'A slice of a VPC address range in one availability zone.',
    samples: [
      ['Private subnet', `resource "aws_subnet" "main" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.0.1.0/24"
  availability_zone = "us-east-1a"
}`],
      ['Public subnet, second zone', `resource "aws_subnet" "public" {
  vpc_id                  = aws_vpc.main.id
  cidr_block              = "10.0.2.0/24"
  availability_zone       = "us-east-1b"
  map_public_ip_on_launch = true
}`],
    ],
    links: [['aws_vpc', 'vpc_id = aws_vpc.main.id']],
  },
  aws_internet_gateway: {
    about: 'Gives a VPC a path to and from the internet.',
    samples: [
      ['Attached to a VPC', `resource "aws_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id
}`],
    ],
    links: [['aws_vpc', 'vpc_id = aws_vpc.main.id']],
  },
  aws_nat_gateway: {
    about: 'Lets private subnets reach the internet without being reachable from it.',
    samples: [
      ['Public NAT with an Elastic IP', `resource "aws_eip" "nat" {
  domain = "vpc"
}

resource "aws_nat_gateway" "main" {
  allocation_id = aws_eip.nat.id
  subnet_id     = aws_subnet.public.id
}`],
      ['Private NAT', `resource "aws_nat_gateway" "private" {
  connectivity_type = "private"
  subnet_id         = aws_subnet.main.id
}`],
    ],
    links: [['aws_subnet', 'subnet_id = aws_subnet.public.id']],
  },
  aws_route_table: {
    about: 'Routing rules for the subnets associated with it.',
    samples: [
      ['Public routes', `resource "aws_route_table" "main" {
  vpc_id = aws_vpc.main.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }
}`],
      ['Private routes through NAT', `resource "aws_route_table" "private" {
  vpc_id = aws_vpc.main.id

  route {
    cidr_block     = "0.0.0.0/0"
    nat_gateway_id = aws_nat_gateway.main.id
  }
}`],
    ],
    links: [
      ['aws_vpc', 'vpc_id = aws_vpc.main.id'],
      ['aws_internet_gateway', 'gateway_id = aws_internet_gateway.main.id'],
      ['aws_nat_gateway', 'nat_gateway_id = aws_nat_gateway.main.id'],
      ['aws_subnet', `resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.main.id
}`],
    ],
  },
  aws_security_group: {
    about: 'A stateful firewall attached to instances, databases, load balancers and more.',
    samples: [
      ['HTTPS in, everything out', `resource "aws_security_group" "main" {
  name   = "web"
  vpc_id = aws_vpc.main.id

  ingress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}`],
      ['Database: allow only the web group', `resource "aws_security_group" "database" {
  name   = "database"
  vpc_id = aws_vpc.main.id
}

resource "aws_vpc_security_group_ingress_rule" "postgres" {
  security_group_id            = aws_security_group.database.id
  referenced_security_group_id = aws_security_group.main.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}`],
    ],
    links: [['aws_vpc', 'vpc_id = aws_vpc.main.id']],
  },
  aws_lb: {
    about: 'Spreads traffic across targets. Application (HTTP) or network (TCP/UDP).',
    samples: [
      ['Application load balancer', `resource "aws_lb" "main" {
  name               = "web"
  load_balancer_type = "application"
  security_groups    = [aws_security_group.main.id]
  subnets            = [aws_subnet.main.id, aws_subnet.public.id]
}`],
      ['Internal network load balancer', `resource "aws_lb" "internal" {
  name               = "internal"
  load_balancer_type = "network"
  internal           = true
  subnets            = [aws_subnet.main.id]
}`],
    ],
    links: [
      ['aws_subnet', 'subnets = [aws_subnet.main.id, aws_subnet.public.id]'],
      ['aws_security_group', 'security_groups = [aws_security_group.main.id]'],
      ['aws_instance', `resource "aws_lb_target_group" "web" {
  name     = "web"
  port     = 80
  protocol = "HTTP"
  vpc_id   = aws_vpc.main.id
}

resource "aws_lb_target_group_attachment" "web" {
  target_group_arn = aws_lb_target_group.web.arn
  target_id        = aws_instance.main.id
}

resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.main.arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.web.arn
  }
}`],
    ],
  },
  aws_instance: {
    about: 'A virtual machine.',
    samples: [
      ['In a subnet', `resource "aws_instance" "main" {
  ami                    = "ami-0123456789abcdef0"
  instance_type          = "t3.micro"
  subnet_id              = aws_subnet.main.id
  vpc_security_group_ids = [aws_security_group.main.id]
}`],
      ['With an IAM role', `resource "aws_iam_instance_profile" "app" {
  name = "app"
  role = aws_iam_role.main.name
}

resource "aws_instance" "worker" {
  ami                  = "ami-0123456789abcdef0"
  instance_type        = "t3.small"
  iam_instance_profile = aws_iam_instance_profile.app.name

  user_data = <<-SCRIPT
    #!/bin/sh
    echo "started" > /tmp/boot.log
  SCRIPT
}`],
    ],
    links: [
      ['aws_subnet', 'subnet_id = aws_subnet.main.id'],
      ['aws_security_group', 'vpc_security_group_ids = [aws_security_group.main.id]'],
      ['aws_iam_role', `resource "aws_iam_instance_profile" "app" {
  name = "app"
  role = aws_iam_role.main.name
}

# then, inside the instance:
#   iam_instance_profile = aws_iam_instance_profile.app.name`],
    ],
  },
  aws_launch_template: {
    about: 'A reusable instance configuration, used by Auto Scaling groups.',
    samples: [
      ['Basic', `resource "aws_launch_template" "main" {
  name_prefix            = "web-"
  image_id               = "ami-0123456789abcdef0"
  instance_type          = "t3.micro"
  vpc_security_group_ids = [aws_security_group.main.id]
}`],
      ['Encrypted root disk', `resource "aws_launch_template" "encrypted" {
  name_prefix   = "secure-"
  image_id      = "ami-0123456789abcdef0"
  instance_type = "t3.micro"

  block_device_mappings {
    device_name = "/dev/xvda"

    ebs {
      volume_size = 20
      encrypted   = true
      kms_key_id  = aws_kms_key.main.arn
    }
  }
}`],
    ],
    links: [
      ['aws_security_group', 'vpc_security_group_ids = [aws_security_group.main.id]'],
      ['aws_kms_key', 'kms_key_id = aws_kms_key.main.arn'],
    ],
  },
  aws_autoscaling_group: {
    about: 'Keeps a set number of instances running and scales that number.',
    samples: [
      ['From a launch template', `resource "aws_autoscaling_group" "main" {
  min_size            = 1
  max_size            = 3
  desired_capacity    = 2
  vpc_zone_identifier = [aws_subnet.main.id]

  launch_template {
    id      = aws_launch_template.main.id
    version = "$Latest"
  }
}`],
    ],
    links: [
      ['aws_launch_template', `launch_template {
  id      = aws_launch_template.main.id
  version = "$Latest"
}`],
      ['aws_subnet', 'vpc_zone_identifier = [aws_subnet.main.id]'],
    ],
  },
  aws_ecs_cluster: {
    about: 'A logical home for ECS services and tasks.',
    samples: [
      ['Basic', `resource "aws_ecs_cluster" "main" {
  name = "app"
}`],
      ['With Container Insights', `resource "aws_ecs_cluster" "observed" {
  name = "observed"

  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}`],
      ['Run a Fargate service on it', `resource "aws_ecs_task_definition" "app" {
  family                   = "app"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512

  container_definitions = jsonencode([{
    name  = "app"
    image = "\${aws_ecr_repository.main.repository_url}:latest"
  }])
}

resource "aws_ecs_service" "app" {
  name            = "app"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.app.arn
  desired_count   = 1
  launch_type     = "FARGATE"

  network_configuration {
    subnets         = [aws_subnet.main.id]
    security_groups = [aws_security_group.main.id]
  }
}`],
    ],
    links: [
      ['aws_ecr_repository', `resource "aws_ecs_task_definition" "app" {
  family                   = "app"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512

  container_definitions = jsonencode([{
    name  = "app"
    image = "\${aws_ecr_repository.main.repository_url}:latest"
  }])
}

resource "aws_ecs_service" "app" {
  name            = "app"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.app.arn
  desired_count   = 1
  launch_type     = "FARGATE"

  network_configuration {
    subnets         = [aws_subnet.main.id]
    security_groups = [aws_security_group.main.id]
  }
}`],
    ],
  },
  aws_eks_cluster: {
    about: 'A managed Kubernetes control plane. The IAM role must trust eks.amazonaws.com.',
    samples: [
      ['Basic', `resource "aws_eks_cluster" "main" {
  name     = "app"
  role_arn = aws_iam_role.main.arn

  vpc_config {
    subnet_ids         = [aws_subnet.main.id, aws_subnet.public.id]
    security_group_ids = [aws_security_group.main.id]
  }
}`],
      ['Worker nodes', `resource "aws_eks_node_group" "workers" {
  cluster_name    = aws_eks_cluster.main.name
  node_group_name = "workers"
  node_role_arn   = aws_iam_role.main.arn
  subnet_ids      = [aws_subnet.main.id]

  scaling_config {
    desired_size = 2
    min_size     = 1
    max_size     = 3
  }
}`],
    ],
    links: [
      ['aws_iam_role', 'role_arn = aws_iam_role.main.arn'],
      ['aws_subnet', 'subnet_ids = [aws_subnet.main.id, aws_subnet.public.id]'],
      ['aws_security_group', 'security_group_ids = [aws_security_group.main.id]'],
    ],
  },
  aws_ecr_repository: {
    about: 'A private registry for container images.',
    samples: [
      ['Scan on push', `resource "aws_ecr_repository" "main" {
  name = "app"

  image_scanning_configuration {
    scan_on_push = true
  }
}`],
      ['Immutable tags, your own key', `resource "aws_ecr_repository" "locked" {
  name                 = "locked"
  image_tag_mutability = "IMMUTABLE"

  encryption_configuration {
    encryption_type = "KMS"
    kms_key         = aws_kms_key.main.arn
  }
}`],
    ],
    links: [['aws_kms_key', 'kms_key = aws_kms_key.main.arn']],
  },
  aws_lambda_function: {
    about: 'Code that runs on demand, without servers. The IAM role must trust lambda.amazonaws.com.',
    samples: [
      ['From a zip file', `resource "aws_lambda_function" "main" {
  function_name = "worker"
  role          = aws_iam_role.main.arn
  runtime       = "nodejs22.x"
  handler       = "index.handler"
  filename      = "lambda.zip"

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }
}`],
      ['Inside a VPC', `resource "aws_lambda_function" "private" {
  function_name = "private-worker"
  role          = aws_iam_role.main.arn
  runtime       = "python3.13"
  handler       = "app.handler"
  filename      = "lambda.zip"
  kms_key_arn   = aws_kms_key.main.arn

  vpc_config {
    subnet_ids         = [aws_subnet.main.id]
    security_group_ids = [aws_security_group.main.id]
  }
}`],
    ],
    links: [
      ['aws_iam_role', 'role = aws_iam_role.main.arn'],
      ['aws_dynamodb_table', 'TABLE_NAME = aws_dynamodb_table.main.name'],
      ['aws_subnet', 'subnet_ids = [aws_subnet.main.id]'],
      ['aws_security_group', 'security_group_ids = [aws_security_group.main.id]'],
      ['aws_kms_key', 'kms_key_arn = aws_kms_key.main.arn'],
      ['aws_sqs_queue', `resource "aws_lambda_event_source_mapping" "queue" {
  event_source_arn = aws_sqs_queue.main.arn
  function_name    = aws_lambda_function.main.arn
}`],
      ['aws_sns_topic', `resource "aws_sns_topic_subscription" "function" {
  topic_arn = aws_sns_topic.main.arn
  protocol  = "lambda"
  endpoint  = aws_lambda_function.main.arn
}

resource "aws_lambda_permission" "sns" {
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.main.function_name
  principal     = "sns.amazonaws.com"
  source_arn    = aws_sns_topic.main.arn
}`],
    ],
  },
  aws_apigatewayv2_api: {
    about: 'An HTTP or WebSocket API in front of your backends.',
    samples: [
      ['HTTP API', `resource "aws_apigatewayv2_api" "main" {
  name          = "app"
  protocol_type = "HTTP"
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.main.id
  name        = "$default"
  auto_deploy = true
}`],
      ['With CORS', `resource "aws_apigatewayv2_api" "browser" {
  name          = "browser"
  protocol_type = "HTTP"

  cors_configuration {
    allow_origins = ["https://example.com"]
    allow_methods = ["GET", "POST"]
  }
}`],
    ],
    links: [
      ['aws_lambda_function', `resource "aws_apigatewayv2_integration" "function" {
  api_id           = aws_apigatewayv2_api.main.id
  integration_type = "AWS_PROXY"
  integration_uri  = aws_lambda_function.main.invoke_arn
}

resource "aws_apigatewayv2_route" "hello" {
  api_id    = aws_apigatewayv2_api.main.id
  route_key = "GET /hello"
  target    = "integrations/\${aws_apigatewayv2_integration.function.id}"
}

resource "aws_lambda_permission" "api" {
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.main.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "\${aws_apigatewayv2_api.main.execution_arn}/*/*"
}`],
    ],
  },
  aws_s3_bucket: {
    about: 'Object storage. Settings such as versioning and encryption are separate resources.',
    samples: [
      ['Private bucket', `resource "aws_s3_bucket" "main" {
  bucket = "my-app-assets-example"
}

resource "aws_s3_bucket_public_access_block" "main" {
  bucket                  = aws_s3_bucket.main.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}`],
      ['Versioned', `resource "aws_s3_bucket" "versioned" {
  bucket = "my-app-backups-example"
}

resource "aws_s3_bucket_versioning" "versioned" {
  bucket = aws_s3_bucket.versioned.id

  versioning_configuration {
    status = "Enabled"
  }
}`],
    ],
    links: [
      ['aws_kms_key', `resource "aws_s3_bucket_server_side_encryption_configuration" "main" {
  bucket = aws_s3_bucket.main.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.main.arn
    }
  }
}`],
    ],
  },
  aws_efs_file_system: {
    about: 'A shared NFS file system. Mount targets connect it to subnets.',
    samples: [
      ['Encrypted', `resource "aws_efs_file_system" "main" {
  encrypted  = true
  kms_key_id = aws_kms_key.main.arn
}`],
      ['Move cold files to cheaper storage', `resource "aws_efs_file_system" "tiered" {
  encrypted = true

  lifecycle_policy {
    transition_to_ia = "AFTER_30_DAYS"
  }
}`],
    ],
    links: [
      ['aws_kms_key', 'kms_key_id = aws_kms_key.main.arn'],
      ['aws_subnet', `resource "aws_efs_mount_target" "main" {
  file_system_id  = aws_efs_file_system.main.id
  subnet_id       = aws_subnet.main.id
  security_groups = [aws_security_group.main.id]
}`],
    ],
  },
  aws_db_instance: {
    about: 'A managed relational database.',
    samples: [
      ['Private PostgreSQL', `resource "aws_db_instance" "main" {
  identifier                  = "app"
  engine                      = "postgres"
  instance_class              = "db.t3.micro"
  allocated_storage           = 20
  username                    = "app"
  manage_master_user_password = true
  skip_final_snapshot         = true
  db_subnet_group_name        = aws_db_subnet_group.main.name
  vpc_security_group_ids      = [aws_security_group.database.id]
}`],
      ['Multi-zone, your own key', `resource "aws_db_instance" "standby" {
  identifier                  = "app-ha"
  engine                      = "mysql"
  instance_class              = "db.t3.small"
  allocated_storage           = 50
  username                    = "app"
  manage_master_user_password = true
  multi_az                    = true
  storage_encrypted           = true
  kms_key_id                  = aws_kms_key.main.arn
  backup_retention_period     = 7
  final_snapshot_identifier   = "app-ha-final"
}`],
    ],
    links: [
      ['aws_db_subnet_group', 'db_subnet_group_name = aws_db_subnet_group.main.name'],
      ['aws_security_group', 'vpc_security_group_ids = [aws_security_group.database.id]'],
      ['aws_kms_key', 'kms_key_id = aws_kms_key.main.arn'],
    ],
  },
  aws_db_subnet_group: {
    about: 'The subnets a database may be placed in. Needs at least two availability zones.',
    samples: [
      ['Two zones', `resource "aws_db_subnet_group" "main" {
  name       = "app"
  subnet_ids = [aws_subnet.main.id, aws_subnet.public.id]
}`],
    ],
    links: [['aws_subnet', 'subnet_ids = [aws_subnet.main.id, aws_subnet.public.id]']],
  },
  aws_dynamodb_table: {
    about: 'A managed key-value and document database.',
    samples: [
      ['On demand', `resource "aws_dynamodb_table" "main" {
  name         = "items"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }
}`],
      ['With a sort key, stream and your own key', `resource "aws_dynamodb_table" "events" {
  name             = "events"
  billing_mode     = "PAY_PER_REQUEST"
  hash_key         = "id"
  range_key        = "created_at"
  stream_enabled   = true
  stream_view_type = "NEW_IMAGE"

  attribute {
    name = "id"
    type = "S"
  }

  attribute {
    name = "created_at"
    type = "N"
  }

  server_side_encryption {
    enabled     = true
    kms_key_arn = aws_kms_key.main.arn
  }
}`],
    ],
    links: [
      ['aws_kms_key', 'kms_key_arn = aws_kms_key.main.arn'],
      ['aws_lambda_function', `resource "aws_lambda_event_source_mapping" "stream" {
  event_source_arn  = aws_dynamodb_table.events.stream_arn
  function_name     = aws_lambda_function.main.arn
  starting_position = "LATEST"
}`],
    ],
  },
  aws_elasticache_cluster: {
    about: 'A managed in-memory cache (Redis or Memcached).',
    samples: [
      ['Redis in private subnets', `resource "aws_elasticache_subnet_group" "cache" {
  name       = "cache"
  subnet_ids = [aws_subnet.main.id]
}

resource "aws_elasticache_cluster" "main" {
  cluster_id         = "cache"
  engine             = "redis"
  node_type          = "cache.t3.micro"
  num_cache_nodes    = 1
  subnet_group_name  = aws_elasticache_subnet_group.cache.name
  security_group_ids = [aws_security_group.main.id]
}`],
      ['Memcached', `resource "aws_elasticache_cluster" "memcached" {
  cluster_id      = "sessions"
  engine          = "memcached"
  node_type       = "cache.t3.micro"
  num_cache_nodes = 2
}`],
    ],
    links: [
      ['aws_subnet', `resource "aws_elasticache_subnet_group" "cache" {
  name       = "cache"
  subnet_ids = [aws_subnet.main.id]
}

# then, inside the cluster:
#   subnet_group_name = aws_elasticache_subnet_group.cache.name`],
      ['aws_security_group', 'security_group_ids = [aws_security_group.main.id]'],
    ],
  },
  aws_sqs_queue: {
    about: 'A message queue between producers and consumers.',
    samples: [
      ['Standard queue', `resource "aws_sqs_queue" "main" {
  name = "jobs"
}`],
      ['With a dead-letter queue', `resource "aws_sqs_queue" "dead_letters" {
  name = "orders-dlq"
}

resource "aws_sqs_queue" "orders" {
  name              = "orders"
  kms_master_key_id = aws_kms_key.main.arn

  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.dead_letters.arn
    maxReceiveCount     = 5
  })
}`],
    ],
    links: [
      ['aws_kms_key', 'kms_master_key_id = aws_kms_key.main.arn'],
      ['aws_sqs_queue', 'deadLetterTargetArn = aws_sqs_queue.dead_letters.arn'],
    ],
  },
  aws_sns_topic: {
    about: 'Publish once, deliver to many subscribers.',
    samples: [
      ['Basic', `resource "aws_sns_topic" "main" {
  name = "alerts"
}`],
      ['Encrypted', `resource "aws_sns_topic" "secure" {
  name              = "secure-alerts"
  kms_master_key_id = aws_kms_key.main.arn
}`],
    ],
    links: [
      ['aws_kms_key', 'kms_master_key_id = aws_kms_key.main.arn'],
      ['aws_sqs_queue', `resource "aws_sns_topic_subscription" "queue" {
  topic_arn = aws_sns_topic.main.arn
  protocol  = "sqs"
  endpoint  = aws_sqs_queue.main.arn
}

data "aws_iam_policy_document" "from_topic" {
  statement {
    actions   = ["sqs:SendMessage"]
    resources = [aws_sqs_queue.main.arn]

    principals {
      type        = "Service"
      identifiers = ["sns.amazonaws.com"]
    }

    condition {
      test     = "ArnEquals"
      variable = "aws:SourceArn"
      values   = [aws_sns_topic.main.arn]
    }
  }
}

resource "aws_sqs_queue_policy" "from_topic" {
  queue_url = aws_sqs_queue.main.id
  policy    = data.aws_iam_policy_document.from_topic.json
}`],
    ],
  },
  aws_cloudfront_distribution: {
    about: 'A content delivery network in front of a bucket or load balancer.',
    samples: [
      ['Serve a private S3 bucket', `resource "aws_cloudfront_origin_access_control" "s3" {
  name                              = "s3"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

resource "aws_cloudfront_distribution" "main" {
  enabled             = true
  default_root_object = "index.html"

  origin {
    origin_id                = "assets"
    domain_name              = aws_s3_bucket.main.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.s3.id
  }

  default_cache_behavior {
    target_origin_id       = "assets"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    # AWS managed policy "CachingOptimized"
    cache_policy_id = "658327ea-f89d-4fab-a63d-7e88639e58f6"
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }
}

# The bucket also needs a policy that lets this distribution read it.`],
      ['In front of a load balancer', `resource "aws_cloudfront_distribution" "app" {
  enabled = true

  origin {
    origin_id   = "app"
    domain_name = aws_lb.main.dns_name

    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "http-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  default_cache_behavior {
    target_origin_id       = "app"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    # AWS managed policy "CachingDisabled"
    cache_policy_id = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad"
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }
}`],
    ],
    links: [
      ['aws_s3_bucket', 'domain_name = aws_s3_bucket.main.bucket_regional_domain_name'],
      ['aws_lb', 'domain_name = aws_lb.main.dns_name'],
    ],
  },
  aws_route53_zone: {
    about: 'The DNS records of a domain.',
    samples: [
      ['Public zone', `resource "aws_route53_zone" "main" {
  name = "example.com"
}`],
      ['Private zone for a VPC', `resource "aws_route53_zone" "internal" {
  name = "internal.example.com"

  vpc {
    vpc_id = aws_vpc.main.id
  }
}`],
    ],
    links: [
      ['aws_vpc', 'vpc_id = aws_vpc.main.id'],
      ['aws_lb', `resource "aws_route53_record" "app" {
  zone_id = aws_route53_zone.main.zone_id
  name    = "app.example.com"
  type    = "A"

  alias {
    name                   = aws_lb.main.dns_name
    zone_id                = aws_lb.main.zone_id
    evaluate_target_health = true
  }
}`],
      ['aws_cloudfront_distribution', `resource "aws_route53_record" "cdn" {
  zone_id = aws_route53_zone.main.zone_id
  name    = "www.example.com"
  type    = "A"

  alias {
    name                   = aws_cloudfront_distribution.main.domain_name
    zone_id                = aws_cloudfront_distribution.main.hosted_zone_id
    evaluate_target_health = false
  }
}

# A custom name also needs "aliases" and an ACM certificate on the distribution.`],
    ],
  },
  aws_iam_role: {
    about: 'Permissions that a service or user can assume. The trust policy says who.',
    samples: [
      ['Role for EC2', `resource "aws_iam_role" "main" {
  name = "app"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "ec2.amazonaws.com" }
    }]
  })
}`],
      ['Role for Lambda, with logging', `resource "aws_iam_role" "function" {
  name = "function"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "logs" {
  role       = aws_iam_role.function.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}`],
    ],
    links: [
      ['aws_s3_bucket', `resource "aws_iam_role_policy" "read_assets" {
  name = "read-assets"
  role = aws_iam_role.main.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "s3:GetObject"
      Resource = "\${aws_s3_bucket.main.arn}/*"
    }]
  })
}`],
    ],
  },
  aws_kms_key: {
    about: 'An encryption key that other services use to protect data.',
    samples: [
      ['With rotation', `resource "aws_kms_key" "main" {
  description         = "app data"
  enable_key_rotation = true
}

resource "aws_kms_alias" "main" {
  name          = "alias/app"
  target_key_id = aws_kms_key.main.key_id
}`],
      ['Signing key', `resource "aws_kms_key" "signing" {
  description              = "release signing"
  key_usage                = "SIGN_VERIFY"
  customer_master_key_spec = "ECC_NIST_P256"
}`],
    ],
  },
  aws_cloudwatch_log_group: {
    about: 'Where log streams are stored. Set a retention period to limit cost.',
    samples: [
      ['30 days', `resource "aws_cloudwatch_log_group" "main" {
  name              = "/app/main"
  retention_in_days = 30
}`],
      ['Logs of a Lambda function', `resource "aws_cloudwatch_log_group" "function" {
  name              = "/aws/lambda/\${aws_lambda_function.main.function_name}"
  retention_in_days = 14
}`],
    ],
    links: [
      ['aws_lambda_function', 'name = "/aws/lambda/\${aws_lambda_function.main.function_name}"'],
    ],
  },
};
