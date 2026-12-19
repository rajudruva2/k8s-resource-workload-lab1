# Kubernetes CPU & Memory Workload Lab

A small Node.js HTTP service that creates **real, bounded CPU and memory workloads** for Kubernetes resource-management training. It is a workload generator, not a production business application.

## What it demonstrates

- CPU-heavy numerical work in a worker thread (`GET /work/cpu?seconds=20`).
- Real memory allocation retained for a short period (`POST /work/memory?mib=256&holdSeconds=30`).
- Current process RSS, heap, external memory and retained workload (`GET /status`).
- Releasing retained memory (`POST /work/release`).
- Kubernetes requests, limits, CPU throttling, memory limits and OOMKilled behavior.

The endpoints have hard bounds: CPU jobs are 1–60 seconds, at most two concurrent jobs; memory requests are 1–400 MiB, at most 400 MiB retained total, and held for 1–120 seconds. This reduces the chance of accidentally exhausting a training node. Still, run it only in a private lab namespace and monitor the node.

## 1. Build and run locally

```bash
docker build -t k8s-resource-workload-lab:v1 .
docker run --rm -p 3000:3000 --memory=768m --cpus=2 k8s-resource-workload-lab:v1
```

In another terminal:

```bash
curl http://localhost:3000/health
curl http://localhost:3000/status
curl 'http://localhost:3000/work/cpu?seconds=20'
curl -X POST 'http://localhost:3000/work/memory?mib=256&holdSeconds=45'
curl http://localhost:3000/status
curl -X POST http://localhost:3000/work/release
```

## 2. Push to Docker Hub

Replace `YOUR_DOCKERHUB_USERNAME` with your Docker Hub username.

```bash
docker login
docker build -t YOUR_DOCKERHUB_USERNAME/k8s-resource-workload-lab:v1 .
docker push YOUR_DOCKERHUB_USERNAME/k8s-resource-workload-lab:v1
```

Update the image field in `k8s/deployment.yaml` with the same image name.

## 3. Deploy to Kubernetes

```bash
kubectl apply -f k8s/namespace.yaml
kubectl apply -f k8s/deployment.yaml
kubectl apply -f k8s/service.yaml
kubectl get pods -n resource-lab -w
kubectl get svc -n resource-lab
kubectl logs deployment/workload-lab -n resource-lab
```

The sample Deployment requests `500m` CPU and `512Mi` memory, with limits of `2` CPU and `768Mi` memory. Check that your node has enough **allocatable** resources before deploying.

Access it through `http://WORKER_NODE_IP:30080` if NodePort traffic is allowed, or use:

```bash
kubectl port-forward -n resource-lab svc/workload-lab 3000:3000
```

Then use `http://localhost:3000`.

## 4. Generate workload and observe

```bash
# Watch live usage in another terminal
kubectl top pod -n resource-lab
kubectl top node

# Generate CPU load for 30 seconds
curl 'http://localhost:3000/work/cpu?seconds=30'

# Allocate 300 MiB for 60 seconds
curl -X POST 'http://localhost:3000/work/memory?mib=300&holdSeconds=60'

# Inspect process memory and retained allocation
curl http://localhost:3000/status
```

`kubectl top` requires Metrics Server to be installed and working. The workload endpoints need to be called; the resource requests alone do not make the process consume CPU or RAM.

## 5. Student experiments

1. Start with requests `500m` CPU / `512Mi` memory and limits `2` CPU / `768Mi`. Generate CPU and memory load and observe `kubectl top pod`.
2. Lower the CPU limit to `250m`, run the CPU endpoint, and compare completion time. CPU limits cause throttling; they do not normally cause `CrashLoopBackOff`.
3. Lower the memory limit to `256Mi`, then request a `300Mi` allocation. Observe whether the container is OOM-killed. The exact result depends on runtime overhead and kernel memory accounting; use a disposable lab.
4. Set requests higher than node allocatable capacity. Observe `Pending` and inspect `kubectl describe pod` for `FailedScheduling` / `Insufficient cpu` / `Insufficient memory`.
5. Restore the original resource values and verify the workload completes.

## Important Kubernetes concepts

- **Requests** are used by the scheduler for placement and influence resource guarantees/weighting. They are not a hard cap on runtime consumption.
- **CPU limits** throttle CPU usage.
- **Memory limits** can result in an OOM kill when the container exceeds its cgroup memory limit.
- **Pending** due to insufficient allocatable resources is different from **OOMKilled** or **CrashLoopBackOff**.

See the official Kubernetes documentation:
- https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/
- https://kubernetes.io/docs/concepts/workloads/pods/downward-api/

## Cleanup

```bash
kubectl delete namespace resource-lab
```
