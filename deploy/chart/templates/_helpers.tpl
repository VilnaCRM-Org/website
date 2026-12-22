{{/*
The runtime config as a script (docs/helm-chart.md). `toJson` runs twice: the inner result is the
text of the page's data block, the outer one makes it a single JavaScript string. It also escapes
<, >, & and the two Unicode line separators, so no value can end the string or a script element.
*/}}
{{- define "website.runtimeConfigScript" -}}
document.getElementById("runtime-config").textContent = {{ .Values.runtimeConfig | toJson | toJson }};
{{- end -}}

{{/*
Every object of the library, with the generated script as its only `config` key. The library puts
`config` into the ConfigMap and into the checksum that restarts the pods.
*/}}
{{- define "website.objects" -}}
{{- $config := dict "RUNTIME_CONFIG_JS" (include "website.runtimeConfigScript" .) -}}
{{- $_ := set (index .Values "vilna-service") "config" $config -}}
{{- include "vilna-service.all" . -}}
{{- end -}}
