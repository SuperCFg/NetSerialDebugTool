//go:build !windows

package main

func platformSerialPortNames() []string {
	return nil
}
