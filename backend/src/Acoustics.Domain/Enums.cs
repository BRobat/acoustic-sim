namespace Acoustics.Domain;

public enum SourcePattern { Omni, Cardioid }

public enum SpectrumPreset { Pink, Speech, Flat, Custom }

public enum SimulationMethod { Geometric, Wave }

public enum SimulationPreset { Draft, Standard, High }

public enum JobStatus { Queued, Running, Succeeded, Failed, Cancelled }
