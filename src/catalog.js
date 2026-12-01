// Provider knowledge: categories, containers, connection rules, templates.

export const PROVIDERS = {
  aws: { id: 'aws', label: 'AWS', color: '#ff9900' },
  google: { id: 'google', label: 'Google Cloud', color: '#4285f4' },
  azurerm: { id: 'azurerm', label: 'Azure', color: '#0089d6' },
  module: { id: 'module', label: 'Module', color: '#a78bfa' },
  other: { id: 'other', label: 'Other', color: '#8b93a7' },
};

export function providerOf(type, kind) {
  if (kind === 'module') return 'module';
  const p = type.split('_')[0];
  if (p === 'google') return 'google';
  if (p === 'azurerm' || p === 'azuread' || p === 'azapi') return 'azurerm';
  if (p === 'aws') return 'aws';
  return 'other';
}

export const CATEGORIES = {
  group:      { label: 'Groups',     color: '#94a3b8', icon: 'group' },
  network:    { label: 'Network',    color: '#38bdf8', icon: 'network' },
  edge:       { label: 'Edge & DNS', color: '#22d3ee', icon: 'globe' },
  compute:    { label: 'Compute',    color: '#f59e0b', icon: 'cpu' },
  container:  { label: 'Containers', color: '#fb923c', icon: 'box' },
  serverless: { label: 'Serverless', color: '#facc15', icon: 'bolt' },
  storage:    { label: 'Storage',    color: '#34d399', icon: 'bucket' },
  database:   { label: 'Databases',  color: '#10b981', icon: 'db' },
  analytics:  { label: 'Analytics',  color: '#2dd4bf', icon: 'chart' },
  messaging:  { label: 'Messaging',  color: '#f472b6', icon: 'queue' },
  security:   { label: 'Security',   color: '#f87171', icon: 'shield' },
  identity:   { label: 'Identity',   color: '#c084fc', icon: 'key' },
  monitoring: { label: 'Monitoring', color: '#a3e635', icon: 'pulse' },
  module:     { label: 'Modules',    color: '#a78bfa', icon: 'module' },
  other:      { label: 'Other',      color: '#8b93a7', icon: 'cube' },
};

// Ordered: first match wins. Patterns run against the type without provider prefix.
const CATEGORY_RULES = [
  ['group', /^(resource_group|project|folder|organization)$/],
  ['security', /(security_group|network_security_group|firewall|waf|kms|key_vault|secret|acm_|certificate|guardduty|shield|ssl_policy|security_policy|macie|inspector|securityhub)/],
  ['identity', /(^iam|_iam|cognito|service_account|role_assignment|role_definition|user_assigned_identity|identity|sso|organizations_)/],
  ['monitoring', /(cloudwatch_log|cloudwatch_metric|cloudwatch_dashboard|cloudtrail|xray|monitoring|logging|log_analytics|application_insights|monitor_|alert)/],
  ['messaging', /(sqs|sns|kinesis|eventbridge|cloudwatch_event|^mq_|pubsub|servicebus|eventhub|eventgrid|event_grid|msk_|cloud_tasks)/],
  ['edge', /(route53|cloudfront|dns|cdn|frontdoor|front_door|global_accelerator|traffic_manager)/],
  ['storage', /^(storage_|s3_|ebs_)/],
  ['serverless', /(lambda|api_gateway|apigateway|sfn_|step_function|cloudfunctions|function_app|logic_app|app_engine|api_management|appsync|cloud_scheduler)/],
  ['container', /(ecs_|eks_|ecr_|container|kubernetes|cloud_run|artifact_registry|gke|aks|app_service|web_app|service_plan|apprunner)/],
  ['database', /(db_|rds|dynamodb|elasticache|redshift|docdb|neptune|sql|spanner|bigtable|firestore|redis|cosmosdb|mysql|postgres|mariadb|memorystore|datastore|opensearch|elasticsearch)/],
  ['analytics', /(bigquery|athena|glue|emr|dataflow|dataproc|synapse|databricks|data_factory|quicksight)/],
  ['storage', /(s3|ebs_|efs|fsx|backup|storage|glacier|filestore|disk|snapshot)/],
  ['network', /(vpc|subnet|route|gateway|(^|_)(nat|eip|lb|elb|alb|ip|public_ip)(_|$)|network|load_balancer|forwarding_rule|address|peering|vpn|interconnect|endpoint|target_group|listener|backend_service|url_map|proxy|router|virtual_network|private_link|bastion)/],
  ['compute', /(instance|launch_template|launch_configuration|autoscaling|ami|ec2|virtual_machine|vm_|scale_set|compute|batch|placement_group|key_pair|image)/],
];

export function categoryOf(type, kind) {
  if (kind === 'module') return 'module';
  const t = type.replace(/^(aws|google|azurerm|azuread|azapi)_/, '');
  for (const [cat, re] of CATEGORY_RULES) if (re.test(t)) return cat;
  return 'other';
}

// Container resources drawn as frames, and the attribute paths that make
// another resource a member of them.
export const CONTAINERS = {
  aws_vpc: ['vpc_id', 'vpc_config.vpc_id'],
  aws_subnet: ['subnet_id', 'subnet_ids', 'subnets', 'vpc_zone_identifier', 'vpc_config.subnet_ids', 'subnet_mapping.subnet_id', 'network_configuration.subnets'],
  google_project: ['project'],
  google_compute_network: ['network', 'network_interface.network'],
  google_compute_subnetwork: ['subnetwork', 'network_interface.subnetwork'],
  azurerm_resource_group: ['resource_group_name'],
  azurerm_virtual_network: ['virtual_network_name'],
  azurerm_subnet: ['subnet_id', 'ip_configuration.subnet_id', 'default_node_pool.vnet_subnet_id', 'vnet_subnet_id', 'delegated_subnet_id', 'virtual_network_subnet_id',
    'frontend_ip_configuration.subnet_id', 'gateway_ip_configuration.subnet_id', 'infrastructure_subnet_id'],
};

export const isContainerType = (t) => Object.hasOwn(CONTAINERS, t);

// Connection rules: [fromTypeRegex, toType, attrPath, form, valueSuffixOrTemplate, extra]
// form: 'scalar' | 'list'. A template uses REF for the target address.
// extra lists other arguments the connection needs: `set` is always written,
// `defaults` only when missing, and `replaces` names arguments that are removed.
// `owns` names a block that only exists for the connection, so it goes when the connection does.
// `route` marks a route, either a 'block' of a route table or a whole 'resource':
// the writer keeps it to one target and gives it a destination.
// `oneKind` names a repeatable block whose copies must all be of the same kind.
// Name every source type that has the argument: types without a rule get depends_on.
const S = 'scalar', L = 'list';
const flag = (path) => ({ set: { [path]: 'true' } });
// An Azure load balancer is public or internal, never both: connecting one kind removes the other's arguments.
const frontend = (...others) => ({
  defaults: { 'frontend_ip_configuration.name': '"internal"' },
  replaces: others.map((arg) => `frontend_ip_configuration.${arg}`),
  oneKind: 'frontend_ip_configuration',
});
const PUBLIC_FRONTEND = ['public_ip_address_id', 'public_ip_prefix_id'];
const INTERNAL_FRONTEND = ['subnet_id', 'private_ip_address', 'private_ip_address_allocation', 'private_ip_address_version', 'zones'];
const trigger = (eventType) => ({ set: { 'event_trigger.event_type': `"${eventType}"` }, owns: 'event_trigger' });
const RULES = [
  // ---------- AWS
  [/^aws_db_instance$/, 'aws_db_subnet_group', 'db_subnet_group_name', S, '.name'],
  [/^aws_elasticache_(cluster|replication_group)$/, 'aws_elasticache_subnet_group', 'subnet_group_name', S, '.name'],
  [/^aws_lb$/, 'aws_subnet', 'subnets', L, '.id'],
  [/^aws_(db_subnet_group|elasticache_subnet_group|redshift_subnet_group)$/, 'aws_subnet', 'subnet_ids', L, '.id'],
  [/^aws_autoscaling_group$/, 'aws_subnet', 'vpc_zone_identifier', L, '.id'],
  [/^aws_(lambda_function)$/, 'aws_subnet', 'vpc_config.subnet_ids', L, '.id'],
  [/^aws_eks_cluster$/, 'aws_subnet', 'vpc_config.subnet_ids', L, '.id'],
  [/^aws_eks_node_group$/, 'aws_subnet', 'subnet_ids', L, '.id'],
  [/^aws_ecs_service$/, 'aws_subnet', 'network_configuration.subnets', L, '.id'],
  [/^aws_vpc_endpoint$/, 'aws_subnet', 'subnet_ids', L, '.id'],
  [/^aws_(instance|nat_gateway|network_interface|efs_mount_target|route_table_association|network_acl_association|ec2_[a-z_]+|directory_service_directory)$/, 'aws_subnet', 'subnet_id', S, '.id'],
  [/^aws_lambda_function$/, 'aws_security_group', 'vpc_config.security_group_ids', L, '.id'],
  [/^aws_eks_cluster$/, 'aws_security_group', 'vpc_config.security_group_ids', L, '.id'],
  [/^aws_ecs_service$/, 'aws_security_group', 'network_configuration.security_groups', L, '.id'],
  [/^aws_(lb|elb)$/, 'aws_security_group', 'security_groups', L, '.id'],
  [/^aws_elasticache_(cluster|replication_group)$/, 'aws_security_group', 'security_group_ids', L, '.id'],
  [/^aws_(security_group_rule|vpc_security_group_ingress_rule|vpc_security_group_egress_rule)$/, 'aws_security_group', 'security_group_id', S, '.id'],
  [/^aws_vpc_endpoint$/, 'aws_security_group', 'security_group_ids', L, '.id'],
  [/^aws_(network_interface|mq_broker)$/, 'aws_security_group', 'security_groups', L, '.id'],
  [/^aws_(instance|db_instance|rds_cluster|launch_template|docdb_cluster|neptune_cluster|redshift_cluster)$/, 'aws_security_group', 'vpc_security_group_ids', L, '.id'],
  [/^aws_(subnet|security_group|internet_gateway|egress_only_internet_gateway|route_table|default_route_table|lb_target_group|vpc_endpoint|network_acl|vpn_gateway|vpc_ipv4_cidr_block_association|flow_log|ec2_[a-z_]+)$/, 'aws_vpc', 'vpc_id', S, '.id'],
  [/^aws_instance$/, 'aws_iam_instance_profile', 'iam_instance_profile', S, '.name'],
  [/^aws_iam_instance_profile$/, 'aws_iam_role', 'role', S, '.name'],
  [/^aws_iam_role_policy(_attachment)?$/, 'aws_iam_role', 'role', S, '.name'],
  [/^aws_iam_role_policy_attachment$/, 'aws_iam_policy', 'policy_arn', S, '.arn'],
  [/^aws_lambda_function$/, 'aws_iam_role', 'role', S, '.arn'],
  [/^aws_eks_cluster$/, 'aws_iam_role', 'role_arn', S, '.arn'],
  [/^aws_eks_node_group$/, 'aws_iam_role', 'node_role_arn', S, '.arn'],
  [/^aws_eks_node_group$/, 'aws_eks_cluster', 'cluster_name', S, '.name'],
  [/^aws_ecs_task_definition$/, 'aws_iam_role', 'execution_role_arn', S, '.arn'],
  [/^aws_ecs_service$/, 'aws_ecs_cluster', 'cluster', S, '.id'],
  [/^aws_ecs_service$/, 'aws_ecs_task_definition', 'task_definition', S, '.arn'],
  [/^aws_ecs_service$/, 'aws_lb_target_group', 'load_balancer.target_group_arn', S, '.arn'],
  [/^aws_lb_listener$/, 'aws_lb', 'load_balancer_arn', S, '.arn'],
  [/^aws_lb_listener$/, 'aws_lb_target_group', 'default_action.target_group_arn', S, '.arn'],
  [/^aws_lb_listener$/, 'aws_acm_certificate', 'certificate_arn', S, '.arn'],
  [/^aws_lb_target_group_attachment$/, 'aws_lb_target_group', 'target_group_arn', S, '.arn'],
  [/^aws_lb_target_group_attachment$/, 'aws_instance', 'target_id', S, '.id'],
  [/^aws_autoscaling_group$/, 'aws_launch_template', 'launch_template.id', S, '.id'],
  [/^aws_autoscaling_group$/, 'aws_lb_target_group', 'target_group_arns', L, '.arn'],
  [/^aws_route_table_association$/, 'aws_route_table', 'route_table_id', S, '.id'],
  [/^aws_route$/, 'aws_route_table', 'route_table_id', S, '.id'],
  [/^aws_route$/, 'aws_internet_gateway', 'gateway_id', S, '.id', { route: 'resource' }],
  [/^aws_route$/, 'aws_nat_gateway', 'nat_gateway_id', S, '.id', { route: 'resource' }],
  [/^aws_route_table$/, 'aws_internet_gateway', 'route.gateway_id', S, '.id', { route: 'block' }],
  [/^aws_route_table$/, 'aws_nat_gateway', 'route.nat_gateway_id', S, '.id', { route: 'block' }],
  [/^aws_nat_gateway$/, 'aws_eip', 'allocation_id', S, '.id'],
  [/^aws_eip$/, 'aws_instance', 'instance', S, '.id'],
  [/^aws_s3_bucket_/, 'aws_s3_bucket', 'bucket', S, '.id'],
  [/^aws_cloudfront_distribution$/, 'aws_s3_bucket', 'origin.domain_name', S, '.bucket_regional_domain_name'],
  [/^aws_cloudfront_distribution$/, 'aws_lb', 'origin.domain_name', S, '.dns_name'],
  [/^aws_cloudfront_distribution$/, 'aws_acm_certificate', 'viewer_certificate.acm_certificate_arn', S, '.arn'],
  [/^aws_sqs_queue_policy$/, 'aws_sqs_queue', 'queue_url', S, '.id'],
  [/^aws_sqs_queue$/, 'aws_sqs_queue', 'redrive_policy', S, 'jsonencode({ deadLetterTargetArn = REF.arn, maxReceiveCount = 5 })'],
  [/^aws_sns_topic_subscription$/, 'aws_sns_topic', 'topic_arn', S, '.arn'],
  [/^aws_sns_topic_subscription$/, 'aws_sqs_queue', 'endpoint', S, '.arn'],
  [/^aws_sns_topic_subscription$/, 'aws_lambda_function', 'endpoint', S, '.arn'],
  [/^aws_lambda_event_source_mapping$/, 'aws_sqs_queue', 'event_source_arn', S, '.arn'],
  [/^aws_lambda_event_source_mapping$/, 'aws_dynamodb_table', 'event_source_arn', S, '.stream_arn'],
  [/^aws_lambda_event_source_mapping$/, 'aws_lambda_function', 'function_name', S, '.arn'],
  [/^aws_lambda_permission$/, 'aws_lambda_function', 'function_name', S, '.function_name'],
  [/^aws_apigatewayv2_(integration|route|stage)$/, 'aws_apigatewayv2_api', 'api_id', S, '.id'],
  [/^aws_apigatewayv2_integration$/, 'aws_lambda_function', 'integration_uri', S, '.invoke_arn'],
  [/^aws_route53_record$/, 'aws_route53_zone', 'zone_id', S, '.zone_id'],
  [/^aws_route53_record$/, 'aws_lb', 'alias.name', S, '.dns_name'],
  [/^aws_route53_record$/, 'aws_cloudfront_distribution', 'alias.name', S, '.domain_name'],
  [/^aws_kms_alias$/, 'aws_kms_key', 'target_key_id', S, '.key_id'],
  [/^aws_(db_instance|rds_cluster|docdb_cluster)$/, 'aws_kms_key', 'kms_key_id', S, '.arn', flag('storage_encrypted')],
  [/^aws_(efs_file_system|ebs_volume|redshift_cluster)$/, 'aws_kms_key', 'kms_key_id', S, '.arn', flag('encrypted')],
  [/^aws_elasticache_replication_group$/, 'aws_kms_key', 'kms_key_id', S, '.arn', flag('at_rest_encryption_enabled')],
  [/^aws_(cloudwatch_log_group|secretsmanager_secret|cloudtrail|s3_object|ebs_snapshot_copy|sagemaker_notebook_instance)$/, 'aws_kms_key', 'kms_key_id', S, '.arn'],
  [/^aws_(neptune_cluster|backup_vault)$/, 'aws_kms_key', 'kms_key_arn', S, '.arn'],
  [/^aws_(sqs_queue|sns_topic)$/, 'aws_kms_key', 'kms_master_key_id', S, '.arn'],
  [/^aws_lambda_function$/, 'aws_kms_key', 'kms_key_arn', S, '.arn'],
  [/^aws_dynamodb_table$/, 'aws_kms_key', 'server_side_encryption.kms_key_arn', S, '.arn', flag('server_side_encryption.enabled')],
  [/^aws_ecr_repository$/, 'aws_kms_key', 'encryption_configuration.kms_key', S, '.arn', { set: { 'encryption_configuration.encryption_type': '"KMS"' } }],
  // ---------- Google Cloud
  [/^google_compute_subnetwork$/, 'google_compute_network', 'network', S, '.id'],
  [/^google_compute_(firewall|router|route|global_address)$/, 'google_compute_network', 'network', S, '.name'],
  [/^google_compute_(instance|instance_template)$/, 'google_compute_network', 'network_interface.network', S, '.id'],
  [/^google_compute_(instance|instance_template)$/, 'google_compute_subnetwork', 'network_interface.subnetwork', S, '.id'],
  [/^google_container_cluster$/, 'google_compute_network', 'network', S, '.name'],
  [/^google_container_cluster$/, 'google_compute_subnetwork', 'subnetwork', S, '.name'],
  [/^google_compute_router_nat$/, 'google_compute_router', 'router', S, '.name'],
  [/^google_container_node_pool$/, 'google_container_cluster', 'cluster', S, '.name'],
  [/^google_sql_(database|user)$/, 'google_sql_database_instance', 'instance', S, '.name'],
  [/^google_storage_bucket_(object|iam_member|iam_binding)$/, 'google_storage_bucket', 'bucket', S, '.name'],
  [/^google_pubsub_subscription$/, 'google_pubsub_topic', 'topic', S, '.id'],
  [/^google_cloudfunctions_function$/, 'google_storage_bucket', 'source_archive_bucket', S, '.name'],
  [/^google_cloudfunctions2_function$/, 'google_storage_bucket', 'build_config.source.storage_source.bucket', S, '.name'],
  [/^google_cloudfunctions_function$/, 'google_pubsub_topic', 'event_trigger.resource', S, '.id', { ...trigger('google.pubsub.topic.publish'), replaces: ['trigger_http'] }],
  [/^google_cloudfunctions2_function$/, 'google_pubsub_topic', 'event_trigger.pubsub_topic', S, '.id', trigger('google.cloud.pubsub.topic.v1.messagePublished')],
  [/^google_cloud_run_v2_service$/, 'google_service_account', 'template.service_account', S, '.email'],
  [/^google_project_iam_member$/, 'google_service_account', 'member', S, '"serviceAccount:${REF.email}"'],
  [/^google_compute_(instance|instance_template)$/, 'google_service_account', 'service_account.email', S, '.email'],
  [/^google_container_node_pool$/, 'google_service_account', 'node_config.service_account', S, '.email'],
  [/^google_dns_record_set$/, 'google_dns_managed_zone', 'managed_zone', S, '.name'],
  [/^google_bigquery_table$/, 'google_bigquery_dataset', 'dataset_id', S, '.dataset_id'],
  [/^google_kms_crypto_key$/, 'google_kms_key_ring', 'key_ring', S, '.id'],
  [/^google_redis_instance$/, 'google_compute_network', 'authorized_network', S, '.id'],
  [/^google_compute_forwarding_rule$/, 'google_compute_region_backend_service', 'backend_service', S, '.id'],
  [/^google_compute_backend_service$/, 'google_compute_health_check', 'health_checks', L, '.id'],
  // ---------- Azure
  [/^azurerm_subnet$/, 'azurerm_virtual_network', 'virtual_network_name', S, '.name'],
  [/^azurerm_network_interface$/, 'azurerm_subnet', 'ip_configuration.subnet_id', S, '.id'],
  [/^azurerm_network_interface$/, 'azurerm_public_ip', 'ip_configuration.public_ip_address_id', S, '.id'],
  [/^azurerm_kubernetes_cluster$/, 'azurerm_subnet', 'default_node_pool.vnet_subnet_id', S, '.id'],
  [/^azurerm_(linux|windows)_(function|web)_app$/, 'azurerm_subnet', 'virtual_network_subnet_id', S, '.id'],
  [/^azurerm_(postgresql|mysql)_flexible_server$/, 'azurerm_subnet', 'delegated_subnet_id', S, '.id'],
  [/^azurerm_lb$/, 'azurerm_subnet', 'frontend_ip_configuration.subnet_id', S, '.id', frontend(...PUBLIC_FRONTEND)],
  [/^azurerm_(bastion_host|firewall|virtual_network_gateway)$/, 'azurerm_subnet', 'ip_configuration.subnet_id', S, '.id'],
  [/^azurerm_application_gateway$/, 'azurerm_subnet', 'gateway_ip_configuration.subnet_id', S, '.id'],
  [/^azurerm_container_app_environment$/, 'azurerm_subnet', 'infrastructure_subnet_id', S, '.id'],
  [/^azurerm_(subnet_[a-z_]+_association|private_endpoint|redis_cache|mssql_managed_instance|app_service_virtual_network_swift_connection|route_server|netapp_volume|mssql_virtual_network_rule)$/, 'azurerm_subnet', 'subnet_id', S, '.id'],
  [/^azurerm_kubernetes_cluster_node_pool$/, 'azurerm_subnet', 'vnet_subnet_id', S, '.id'],
  [/^azurerm_(linux|windows)_virtual_machine$/, 'azurerm_network_interface', 'network_interface_ids', L, '.id'],
  [/^azurerm_subnet_network_security_group_association$/, 'azurerm_network_security_group', 'network_security_group_id', S, '.id'],
  [/^azurerm_network_interface_security_group_association$/, 'azurerm_network_security_group', 'network_security_group_id', S, '.id'],
  [/^azurerm_network_interface_security_group_association$/, 'azurerm_network_interface', 'network_interface_id', S, '.id'],
  [/^azurerm_network_security_rule$/, 'azurerm_network_security_group', 'network_security_group_name', S, '.name'],
  [/^azurerm_storage_container$/, 'azurerm_storage_account', 'storage_account_id', S, '.id', { replaces: ['storage_account_name'] }],
  [/^azurerm_storage_(queue|share|table)$/, 'azurerm_storage_account', 'storage_account_name', S, '.name'],
  [/^azurerm_(linux|windows)_function_app$/, 'azurerm_storage_account', 'storage_account_name', S, '.name'],
  [/^azurerm_(linux|windows)_(function|web)_app$/, 'azurerm_service_plan', 'service_plan_id', S, '.id'],
  [/^azurerm_mssql_database$/, 'azurerm_mssql_server', 'server_id', S, '.id'],
  [/^azurerm_postgresql_flexible_server_database$/, 'azurerm_postgresql_flexible_server', 'server_id', S, '.id'],
  [/^azurerm_key_vault_(secret|key|certificate|access_policy)$/, 'azurerm_key_vault', 'key_vault_id', S, '.id'],
  [/^azurerm_role_assignment$/, 'azurerm_user_assigned_identity', 'principal_id', S, '.principal_id'],
  [/^azurerm_servicebus_(queue|topic)$/, 'azurerm_servicebus_namespace', 'namespace_id', S, '.id'],
  [/^azurerm_lb_(backend_address_pool|probe|rule)$/, 'azurerm_lb', 'loadbalancer_id', S, '.id'],
  [/^azurerm_lb$/, 'azurerm_public_ip', 'frontend_ip_configuration.public_ip_address_id', S, '.id', frontend(...INTERNAL_FRONTEND)],
  [/^azurerm_container_registry_/, 'azurerm_container_registry', 'container_registry_name', S, '.name'],
  [/^azurerm_application_insights$/, 'azurerm_log_analytics_workspace', 'workspace_id', S, '.id'],
  [/^azurerm_kubernetes_cluster$/, 'azurerm_log_analytics_workspace', 'oms_agent.log_analytics_workspace_id', S, '.id'],
  [/^azurerm_(monitor_diagnostic_setting|container_app_environment|log_analytics_saved_search)$/, 'azurerm_log_analytics_workspace', 'log_analytics_workspace_id', S, '.id'],
  [/^azurerm_log_analytics_solution$/, 'azurerm_log_analytics_workspace', 'workspace_resource_id', S, '.id'],
  // Nearly every resource lives in a resource group. Child resources are placed through their parent instead.
  [/^azurerm_(?!(resource_group|role_assignment|role_definition|mssql_database|kubernetes_cluster_node_pool|monitor_diagnostic_setting|app_service_virtual_network_swift_connection)$|storage_(container|queue|share|table|blob)$|servicebus_(queue|topic|subscription)$|key_vault_(secret|key|certificate|access_policy)$|(postgresql|mysql)_flexible_server_|lb_|container_registry_(task|cache_rule|credential_set)|\w+_association$)/, 'azurerm_resource_group', 'resource_group_name', S, '.name'],
];

/** Find how `from` should reference `to`. Returns a rule or null. */
export function findRule(fromType, toType) {
  for (const [re, to, attr, form, suffix, extra] of RULES) {
    if (to === toType && re.test(fromType)) return { attr, form, suffix, ...extra };
  }
  return null;
}

/** Build the HCL expression that references `toAddr` per the rule. */
export function refExpr(rule, toAddr) {
  if (!rule) return toAddr;
  if (rule.suffix.includes('REF')) return rule.suffix.replaceAll('REF', toAddr);
  return toAddr + rule.suffix;
}

// ---------------------------------------------------------------- palette
// Templates: HCL body lines; NAME is replaced by a kebab-case name.
export const PALETTE = {
  aws: [
    ['aws_vpc', 'VPC', 'cidr_block           = "10.0.0.0/16"\nenable_dns_hostnames = true\n\ntags = {\n  Name = "NAME"\n}'],
    ['aws_subnet', 'Subnet', 'cidr_block        = "10.0.1.0/24"\navailability_zone = "us-east-1a"'],
    ['aws_internet_gateway', 'Internet Gateway', ''],
    ['aws_nat_gateway', 'NAT Gateway', ''],
    ['aws_route_table', 'Route Table', ''],
    ['aws_security_group', 'Security Group', 'name        = "NAME"\ndescription = "Managed by Infraz"'],
    ['aws_lb', 'Load Balancer', 'name               = "NAME"\nload_balancer_type = "application"'],
    ['aws_instance', 'EC2 Instance', 'ami           = "ami-0123456789abcdef0"\ninstance_type = "t3.micro"'],
    ['aws_launch_template', 'Launch Template', 'name_prefix   = "NAME-"\nimage_id      = "ami-0123456789abcdef0"\ninstance_type = "t3.micro"'],
    ['aws_autoscaling_group', 'Auto Scaling Group', 'min_size         = 1\nmax_size         = 3\ndesired_capacity = 2'],
    ['aws_ecs_cluster', 'ECS Cluster', 'name = "NAME"'],
    ['aws_eks_cluster', 'EKS Cluster', 'name = "NAME"'],
    ['aws_ecr_repository', 'ECR Repository', 'name = "NAME"'],
    ['aws_lambda_function', 'Lambda Function', 'function_name = "NAME"\nruntime       = "nodejs20.x"\nhandler       = "index.handler"\nfilename      = "lambda.zip"'],
    ['aws_apigatewayv2_api', 'API Gateway (HTTP)', 'name          = "NAME"\nprotocol_type = "HTTP"'],
    ['aws_s3_bucket', 'S3 Bucket', 'bucket = "NAME"'],
    ['aws_efs_file_system', 'EFS File System', 'encrypted = true'],
    ['aws_db_instance', 'RDS Database', 'identifier                  = "NAME"\nengine                      = "postgres"\ninstance_class              = "db.t3.micro"\nallocated_storage           = 20\nusername                    = "app"\nmanage_master_user_password = true\nskip_final_snapshot         = true'],
    ['aws_db_subnet_group', 'DB Subnet Group', 'name = "NAME"'],
    ['aws_dynamodb_table', 'DynamoDB Table', 'name         = "NAME"\nbilling_mode = "PAY_PER_REQUEST"\nhash_key     = "id"\n\nattribute {\n  name = "id"\n  type = "S"\n}'],
    ['aws_elasticache_cluster', 'ElastiCache', 'cluster_id      = "NAME"\nengine          = "redis"\nnode_type       = "cache.t3.micro"\nnum_cache_nodes = 1'],
    ['aws_sqs_queue', 'SQS Queue', 'name = "NAME"'],
    ['aws_sns_topic', 'SNS Topic', 'name = "NAME"'],
    ['aws_cloudfront_distribution', 'CloudFront', ''],
    ['aws_route53_zone', 'Route 53 Zone', 'name = "example.com"'],
    ['aws_iam_role', 'IAM Role', 'name = "NAME"\nassume_role_policy = jsonencode({\n  Version = "2012-10-17"\n  Statement = [{\n    Effect    = "Allow"\n    Action    = "sts:AssumeRole"\n    Principal = { Service = "ec2.amazonaws.com" }\n  }]\n})'],
    ['aws_kms_key', 'KMS Key', 'description         = "NAME"\nenable_key_rotation = true'],
    ['aws_cloudwatch_log_group', 'Log Group', 'name              = "/app/NAME"\nretention_in_days = 30'],
  ],
  google: [
    ['google_compute_network', 'VPC Network', 'name                    = "NAME"\nauto_create_subnetworks = false'],
    ['google_compute_subnetwork', 'Subnetwork', 'name          = "NAME"\nip_cidr_range = "10.10.0.0/24"\nregion        = "us-central1"'],
    ['google_compute_firewall', 'Firewall', 'name          = "NAME"\nsource_ranges = ["0.0.0.0/0"]\n\nallow {\n  protocol = "tcp"\n  ports    = ["443"]\n}'],
    ['google_compute_router', 'Cloud Router', 'name   = "NAME"\nregion = "us-central1"'],
    ['google_compute_instance', 'Compute Instance', 'name         = "NAME"\nmachine_type = "e2-small"\nzone         = "us-central1-a"\n\nboot_disk {\n  initialize_params {\n    image = "debian-cloud/debian-12"\n  }\n}\n\nnetwork_interface {\n}'],
    ['google_container_cluster', 'GKE Cluster', 'name               = "NAME"\nlocation           = "us-central1"\ninitial_node_count = 1'],
    ['google_cloud_run_v2_service', 'Cloud Run', 'name     = "NAME"\nlocation = "us-central1"\n\ntemplate {\n  containers {\n    image = "us-docker.pkg.dev/cloudrun/container/hello"\n  }\n}'],
    ['google_cloudfunctions2_function', 'Cloud Function', 'name     = "NAME"\nlocation = "us-central1"'],
    ['google_storage_bucket', 'Storage Bucket', 'name     = "NAME"\nlocation = "US"\n\nuniform_bucket_level_access = true'],
    ['google_sql_database_instance', 'Cloud SQL', 'name             = "NAME"\ndatabase_version = "POSTGRES_16"\nregion           = "us-central1"\n\nsettings {\n  tier = "db-f1-micro"\n}'],
    ['google_redis_instance', 'Memorystore Redis', 'name           = "NAME"\nmemory_size_gb = 1'],
    ['google_bigquery_dataset', 'BigQuery Dataset', 'dataset_id = "NAME"'],
    ['google_pubsub_topic', 'Pub/Sub Topic', 'name = "NAME"'],
    ['google_pubsub_subscription', 'Pub/Sub Subscription', 'name = "NAME"'],
    ['google_dns_managed_zone', 'Cloud DNS Zone', 'name     = "NAME"\ndns_name = "example.com."'],
    ['google_service_account', 'Service Account', 'account_id   = "NAME"\ndisplay_name = "NAME"'],
    ['google_kms_key_ring', 'KMS Key Ring', 'name     = "NAME"\nlocation = "us-central1"'],
  ],
  azurerm: [
    ['azurerm_resource_group', 'Resource Group', 'name     = "NAME"\nlocation = "westeurope"'],
    ['azurerm_virtual_network', 'Virtual Network', 'name          = "NAME"\nlocation      = "westeurope"\naddress_space = ["10.0.0.0/16"]'],
    ['azurerm_subnet', 'Subnet', 'name             = "NAME"\naddress_prefixes = ["10.0.1.0/24"]'],
    ['azurerm_network_security_group', 'Network Security Group', 'name     = "NAME"\nlocation = "westeurope"'],
    ['azurerm_public_ip', 'Public IP', 'name              = "NAME"\nlocation          = "westeurope"\nallocation_method = "Static"'],
    ['azurerm_lb', 'Load Balancer', 'name     = "NAME"\nlocation = "westeurope"'],
    ['azurerm_network_interface', 'Network Interface', 'name     = "NAME"\nlocation = "westeurope"\n\nip_configuration {\n  name                          = "internal"\n  private_ip_address_allocation = "Dynamic"\n}'],
    ['azurerm_linux_virtual_machine', 'Linux VM', 'name           = "NAME"\nlocation       = "westeurope"\nsize           = "Standard_B2s"\nadmin_username = "azureuser"\n\nos_disk {\n  caching              = "ReadWrite"\n  storage_account_type = "Standard_LRS"\n}\n\nsource_image_reference {\n  publisher = "Canonical"\n  offer     = "ubuntu-24_04-lts"\n  sku       = "server"\n  version   = "latest"\n}'],
    ['azurerm_kubernetes_cluster', 'AKS Cluster', 'name       = "NAME"\nlocation   = "westeurope"\ndns_prefix = "NAME"\n\ndefault_node_pool {\n  name       = "default"\n  node_count = 1\n  vm_size    = "Standard_D2s_v5"\n}\n\nidentity {\n  type = "SystemAssigned"\n}'],
    ['azurerm_container_registry', 'Container Registry', 'name     = "NAME"\nlocation = "westeurope"\nsku      = "Basic"'],
    ['azurerm_service_plan', 'App Service Plan', 'name     = "NAME"\nlocation = "westeurope"\nos_type  = "Linux"\nsku_name = "B1"'],
    ['azurerm_linux_function_app', 'Function App', 'name     = "NAME"\nlocation = "westeurope"\n\nsite_config {}'],
    ['azurerm_storage_account', 'Storage Account', 'name                     = "NAME"\nlocation                 = "westeurope"\naccount_tier             = "Standard"\naccount_replication_type = "LRS"'],
    ['azurerm_storage_container', 'Blob Container', 'name = "NAME"'],
    ['azurerm_postgresql_flexible_server', 'PostgreSQL Flexible', 'name     = "NAME"\nlocation = "westeurope"\nversion  = "16"\nsku_name = "B_Standard_B1ms"'],
    ['azurerm_cosmosdb_account', 'Cosmos DB', 'name                = "NAME"\nlocation            = "westeurope"\noffer_type          = "Standard"\n\nconsistency_policy {\n  consistency_level = "Session"\n}\n\ngeo_location {\n  location          = "westeurope"\n  failover_priority = 0\n}'],
    ['azurerm_key_vault', 'Key Vault', 'name      = "NAME"\nlocation  = "westeurope"\nsku_name  = "standard"\ntenant_id = var.tenant_id'],
    ['azurerm_servicebus_namespace', 'Service Bus', 'name     = "NAME"\nlocation = "westeurope"\nsku      = "Standard"'],
    ['azurerm_log_analytics_workspace', 'Log Analytics', 'name     = "NAME"\nlocation = "westeurope"\nsku      = "PerGB2018"'],
    ['azurerm_user_assigned_identity', 'Managed Identity', 'name     = "NAME"\nlocation = "westeurope"'],
  ],
};

export function paletteEntry(type) {
  for (const list of Object.values(PALETTE)) {
    const e = list.find((x) => x[0] === type);
    if (e) return { type: e[0], label: e[1], body: e[2] };
  }
  return null;
}

/** Short human label for a resource type: aws_security_group -> Security Group */
export function typeLabel(type) {
  const e = paletteEntry(type);
  if (e) return e.label;
  return type.replace(/^(aws|google|azurerm|azuread|azapi)_/, '')
    .split('_').map((w) => w ? w[0].toUpperCase() + w.slice(1) : w).join(' ')
    .replace(/\b(Vpc|Iam|Kms|Sql|Dns|Lb|Ip|Eip|Ecs|Eks|Ecr|Sqs|Sns|Rds|Db|Vm|Acm|Waf|Api|Nat|Ssl|Cdn)\b/g, (m) => m.toUpperCase());
}
