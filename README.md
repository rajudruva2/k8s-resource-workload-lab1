# Kubernetes Resource Workload Lab (v0.2)

A bounded Node.js workload app for teaching Kubernetes CPU/memory requests, limits, scheduling, CPU throttling and OOMKilled behavior. Use only in a private training cluster.

## 1. Build and push

```bash
docker build -t rajvam6806/k8s-resource-workload-lab1:0.2 .
docker push rajvam6806/k8s-resource-workload-lab1:0.2
```

Update the image in `k8s/deployment.yaml` if you use another registry.

## 2. Deploy

```bash
kubectl apply -f k8s/namespace.yaml
kubectl apply -f k8s/deployment.yaml
kubectl apply -f k8s/service.yaml
kubectl get pods -n resource-lab -w
kubectl logs deployment/workload-lab -n resource-lab
```

The application validates requests at startup using the Kubernetes Downward API. It requires at least **500m CPU request** and **512Mi memory request**. If either request is below the minimum, the process exits with code 1 and Kubernetes will restart it (typically `CrashLoopBackOff`). This is intentional lab behavior.

## 3. Test startup validation failures

Edit `k8s/deployment.yaml`, then apply it. Change only one request at a time.

* CPU failure: `requests.cpu: 100m`, memory request `512Mi`.
* Memory failure: CPU request `500m`, `requests.memory: 256Mi`.
* Success: CPU request `500m`, memory request `512Mi` or higher.

```bash
kubectl apply -f k8s/deployment.yaml
kubectl get pods -n resource-lab
kubectl logs deployment/workload-lab -n resource-lab --previous
```

Note: requests are scheduler reservations. The app deliberately checks the request values; Kubernetes does not normally fail an application merely because a request is small. A low CPU **limit** causes throttling, not a startup failure.

## 4. Generate real CPU load

```bash
kubectl port-forward -n resource-lab svc/workload-lab 3000:3000
curl 'http://localhost:3000/work/cpu?seconds=25'
kubectl top pod -n resource-lab
```

The CPU endpoint uses a worker thread to perform CPU-intensive calculations for up to 60 seconds. Try a CPU limit of `100m` with a valid `500m` request, then compare with a `1` CPU limit. A low limit should throttle the job; it should not cause request-validation failure.

## 5. Generate real memory load

With the Deployment's memory request and limit both set to `512Mi` (request must not exceed limit), start a memory allocation: 

```bash
curl -X POST 'http://localhost:3000/work/memory?mib=600&holdSeconds=90'
kubectl get pods -n resource-lab -w
kubectl describe pod -n resource-lab -l app=workload-lab
```

This deliberately attempts to retain 600MiB, exceeding the 512Mi container memory limit; the container may be OOMKilled. This test is intentionally disruptive and should be run only in a disposable training namespace. If the pod survives due to environment-specific memory accounting, inspect `kubectl top pod` and increase the requested workload in small increments (the app caps it at 600MiB).

To release memory before expiry (if the process is still alive):

```bash
curl -X POST http://localhost:3000/work/release
```

## 6. Observe

```bash
kubectl top pod -n resource-lab
kubectl describe pod -n resource-lab -l app=workload-lab
kubectl get events -n resource-lab --sort-by=.lastTimestamp
kubectl logs deployment/workload-lab -n resource-lab --previous
```

## Endpoints

* `GET /` - instructions
* `GET /health` - health check
* `GET /status` - request values and process memory metrics
* `GET /work/cpu?seconds=20` - bounded CPU work (1-60 seconds)
* `POST /work/memory?mib=256&holdSeconds=30` - allocate and retain memory (1-600MiB, 1-120 seconds; total cap 600MiB)
* `POST /work/release` - release retained allocations

The service uses no authentication. Do not expose it publicly or run it on production workloads.
