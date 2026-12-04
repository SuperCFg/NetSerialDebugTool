//go:build windows

package main

import (
	"strings"

	"golang.org/x/sys/windows/registry"
)

// platformSerialPortNames reads ports registered in SERIALCOMM. Some USB-serial
// drivers (notably CH340 clones) are absent from the Setup API enumeration.
func platformSerialPortNames() []string {
	key, err := registry.OpenKey(registry.LOCAL_MACHINE, `HARDWARE\DEVICEMAP\SERIALCOMM`, registry.QUERY_VALUE)
	if err != nil {
		return nil
	}
	defer key.Close()

	valueNames, err := key.ReadValueNames(0)
	if err != nil {
		return nil
	}
	ports := make([]string, 0, len(valueNames))
	for _, valueName := range valueNames {
		name, _, err := key.GetStringValue(valueName)
		if err != nil {
			continue
		}
		name = strings.TrimSpace(name)
		if name != "" {
			ports = append(ports, name)
		}
	}
	return ports
}
