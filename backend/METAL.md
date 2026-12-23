# Running Wave on Apple Silicon

Use the native arm64 .NET 10 SDK on macOS 15 or newer with Xcode command line tools and a macOS 15 or newer SDK. Run these commands from the backend directory with the usual API credentials configured.

```sh
docker compose up -d postgres
dotnet run --project src/Acoustics.Api -c Release
```

The worker defaults to `Worker:WaveBackend=Auto`. Check the API logs for the device name, measured rates and the backend chosen for each Wave job. The first job waits for calibration. The API container runs Linux and uses CPU. Geometric simulations always run on CPU.

| Environment variable | Behaviour |
|---|---|
| `Worker__WaveBackend=Auto` | Select Metal when it wins the closest grid benchmark and its fields fit the device budget. Retry a failed Metal run once from the beginning on CPU if memory permits. |
| `Worker__WaveBackend=Metal` | Require Metal for Wave jobs. A missing device, shader error or allocation failure fails the job with a diagnostic. |
| `Worker__WaveBackend=Cpu` | Skip GPU initialization and run the SIMD solver. |

For example, force a GPU run with `Worker__WaveBackend=Metal dotnet run --project src/Acoustics.Api -c Release`. Restart the API after changing the setting. The parameterless `WaveSolver` used outside the API stays CPU-only.

## Building and troubleshooting

The solver project builds an Objective-C++ bridge with Clang and copies `libAcousticMetal.dylib` beside the application on build and publish. Deploy the complete publish directory. The shader source is embedded in the solver assembly and compiled on first device access. No offline Metal compiler is needed. For a build without Apple tools use `dotnet build -p:BuildMetal=false`.

If the device probe fails, check that `dotnet --info` reports osx-arm64 and the process has access to a GPU. If allocation fails, lower the FDTD frequency or choose a smaller preset. Metal uses 25 bytes per padded field element, plus output and recording buffers. The estimate covers fields only. One Metal job runs at a time per worker process. Cancellation is checked between batches of at most 32 steps.

## Validation

Run the physics suite separately for each backend. The Metal tests require a real GPU and fail if it cannot be initialized.

```sh
dotnet test tests/Acoustics.Solvers.Tests -c Release
dotnet test tests/Acoustics.Solvers.Tests -c Release --environment ACOUSTICS_TEST_METAL=1 --filter 'FullyQualifiedName!~Benchmark'
dotnet test tests/Acoustics.Solvers.Tests -c Release --environment ACOUSTICS_TEST_METAL=1 --filter 'FullyQualifiedName~MetalTests.Benchmark' --logger 'console;verbosity=detailed'
```

For reproducible timings run the benchmarks alone. The room test uses one source and one receiver in a 3 × 2 × 2.4 m room. The test samples the process working set at each progress report. It includes managed memory retained from previous runs and may exclude GPU allocations. The kernel benchmark measures field updates alone. Real runs also include voxelization, sampling, filtering and acoustic metrics.

## Reference measurements

One Release run on an Apple M2 Max with the room above gave the following results. Each timing covers the complete solver call, including geometry preparation and result generation. The peak columns show sampled process memory in MB.

| Preset | CPU seconds | Metal seconds | Speedup | CPU peak | Metal peak |
|---|---:|---:|---:|---:|---:|
| Draft | 3.612 | 0.811 | 4.45× | 128 | 142 |
| Standard | 23.785 | 6.500 | 3.66× | 174 | 201 |
| High | 117.701 | 54.328 | 2.17× | 302 | 451 |

In a separate warmed kernel test, throughput in billions of cell updates per second was 1.91 CPU and 6.93 Metal on 64³, 3.47 and 13.84 on 128³, and 4.23 and 8.34 on 256³. Expect different results with other chips, grid shapes, room contents and recording settings.
